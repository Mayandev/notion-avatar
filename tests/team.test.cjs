const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
test('each site language has both the entry and complete team copy and is discoverable', () => {
  const { i18n } = require('../next-i18next.config.js');
  const sitemap = fs.readFileSync('public/sitemap.xml', 'utf8');
  const keys = Object.keys(require('../public/locales/en/team.json'));
  for (const lang of i18n.locales) {
    const base = '../public/locales/' + lang;
    const translations = require(base + '/team.json');
    assert.ok(translations.entry);
    assert.ok(translations.pay.includes('{{price}}'));
    assert.deepEqual(Object.keys(translations), keys);
    assert.ok(translations.progress.includes('{{total}}'));
    const prefix = lang === 'en' ? '' : '/' + lang;
    assert.ok(
      sitemap.includes(
        '<loc>https://notion-avatar.app' + prefix + '/team</loc>',
      ),
    );
  }
});

const { PGlite } = require('@electric-sql/pglite');
const { teamPrice, load } = require('./team-helper.cjs');

test('tiers use actual people and there is no registration list', () => {
  assert.deepEqual(
    [1, 2, 5, 6, 15, 16, 2.1, '2'].map((n) => teamPrice(n)?.price),
    [undefined, 4.99, 4.99, 19.99, 19.99, undefined, undefined, undefined],
  );
  const page = fs.readFileSync('src/components/TeamStudio.tsx', 'utf8');
  assert.doesNotMatch(page, /type="email"|waitlist/);
  assert.equal(fs.existsSync('src/pages/api/team-waitlist.ts'), false);
});

test('team database checks access, payment, expiry, slot limits, recovery and concurrency', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema auth; create table auth.users(id uuid primary key);create role anon;create role authenticated;create role service_role bypassrls;
 create schema cron;create function cron.schedule(text,text,text) returns int language sql as $$select 1$$;`);
    await db.exec(
      fs.readFileSync(
        'supabase/migrations/20261221160000_team_orders.sql',
        'utf8',
      ),
    );
    const owner = crypto.randomUUID(),
      other = crypto.randomUUID(),
      id = crypto.randomUUID();
    const scalar = async (sql) =>
      Object.values((await db.query(sql)).rows[0])[0];
    const claim = (slot, user = owner) =>
      scalar(
        `select claim_team_image('${id}','${user}',${slot},gen_random_uuid())`,
      );
    await db.exec(
      `insert into auth.users values ('${owner}');insert into team_orders(id,user_id,members,amount,session_id) values('${id}','${owner}',2,999,'cs');`,
    );
    await db.exec(
      fs.readFileSync(
        'supabase/migrations/20270101030000_small_team_price.sql',
        'utf8',
      ),
    );
    assert.equal(await scalar('select amount from team_orders'), 999);
    for (const [members, amount] of [
      [2, 498],
      [5, 1999],
      [6, 499],
      [6, 999],
    ]) {
      await assert.rejects(
        db.exec(`insert into team_orders(id,user_id,members,amount,session_id)
        values(gen_random_uuid(),'${owner}',${members},${amount},'invalid')`),
        /team_orders_amount_check/,
      );
    }
    assert.equal(
      await scalar(
        "select has_table_privilege('authenticated','team_images','SELECT')",
      ),
      false,
    );
    assert.equal(
      await scalar(
        "select has_function_privilege('anon','claim_team_image(uuid,uuid,int,uuid)','EXECUTE')",
      ),
      false,
    );
    await db.exec('set role service_role;');
    assert.equal(await claim(0), 'invalid');
    await db.exec("update team_orders set payment_intent='pi';");
    const paid = await scalar('select paid_at from team_orders');
    await db.exec("update team_orders set paid_at=now()+interval '1 day';");
    assert.deepEqual(await scalar('select paid_at from team_orders'), paid);
    assert.equal(await claim(0, other), 'invalid');
    assert.equal(await claim(2), 'incomplete');
    assert.equal(await claim(3), 'invalid');
    assert.equal(await claim(0), 'claimed');
    assert.equal(await claim(0), 'busy');
    await db.exec(
      "update team_images set started_at=now()-interval '4 minutes';",
    );
    assert.equal(await claim(0), 'claimed');
    assert.equal(await claim(1), 'claimed');
    await db.exec(
      "update team_images set image='data:image/png;base64,aGVsbG8h',lease=null;",
    );
    assert.equal(await claim(0), 'ready');
    assert.equal(await claim(2), 'claimed');
    await db.exec('update team_images set attempts=5,lease=null where slot=2;');
    assert.equal(await claim(2), 'limit');
    await db.exec(
      `reset role; alter table team_orders disable trigger team_payment; update team_orders set paid_at=now()-interval '31 days';`,
    );
    assert.equal(await claim(0), 'invalid');
  } finally {
    await db.close();
  }
});

test('team PNG keeps each member in order with a shared circular outline and no extra model call', async () => {
  const sharp = require('sharp');
  const { teamPortrait } = load('lib/team-portrait', {
    './gemini': {},
    sharp: { default: sharp },
  });
  const fixtures = await Promise.all(
    Array.from({ length: 15 }, async (_, i) => {
      const gray = 15 + i * 12;
      const data = await sharp({
        create: {
          width: 64,
          height: 64,
          channels: 3,
          background: { r: gray, g: gray, b: gray },
        },
      })
        .png()
        .toBuffer();
      return 'data:image/png;base64,' + data.toString('base64');
    }),
  );
  for (const count of [2, 3, 5, 6, 7, 11, 15]) {
    const { image, fallback } = await teamPortrait(fixtures.slice(0, count));
    assert.equal(fallback, false);
    assert.ok(image.length <= 3200000);
    const { data, info } = await sharp(
      Buffer.from(image.split(',')[1], 'base64'),
    )
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const pixel = (x, y) => data[y * info.width + x];
    assert.equal(pixel(0, 0), 255);
    const rows = Math.ceil(count / 5);
    // Scan each row at eye level. There should only be two black edges,
    // with all the original shades visible between them in upload order.
    const seen = [];
    for (let i = 0; i < rows; i++) {
      const y = Math.floor(((i + 0.5) * info.height) / rows);
      const runs = [];
      for (let x = 0; x < info.width; x++) {
        const value = pixel(x, y);
        if (runs.length && runs.at(-1).value === value) runs.at(-1).length++;
        else runs.push({ value, length: 1 });
      }
      assert.equal(runs.filter((r) => r.value === 0 && r.length > 2).length, 2);
      seen.push(
        ...runs
          .filter((r) => r.value > 0 && r.value < 250 && r.length > 100)
          .map((r) => r.value),
      );
    }
    assert.equal(seen.length, count);
    seen.forEach((value, i) => assert.ok(Math.abs(value - (15 + i * 12)) <= 1));
    // The circular silhouette excludes both upper corners.
    assert.equal(
      pixel(Math.floor(info.width * 0.04), Math.floor(info.height * 0.04)),
      255,
    );
  }
  await assert.rejects(teamPortrait(fixtures.slice(0, 1)), /Invalid team size/);
  await assert.rejects(
    teamPortrait([...fixtures, fixtures[0]]),
    /Invalid team size/,
  );
});

test('checkout and paid generation are owner-only, resumable and idempotent', async () => {
  const sharp = require('sharp');
  const team = require('./team-helper.cjs');
  const id = crypto.randomUUID(),
    owner = crypto.randomUUID();
  let user = { id: owner },
    calls = 0,
    session,
    generated = 0;
  const records = {
    team_orders: [],
    team_images: [],
    team_previews: [],
    team_preview_images: [],
    team_preview_testers: [],
  };
  const raw = await sharp({
    create: { width: 1024, height: 1024, channels: 3, background: 'white' },
  })
    .png()
    .toBuffer();
  const clean = 'data:image/png;base64,' + raw.toString('base64');
  let trial = true;
  const db = {
    from(table) {
      const rows = records[table],
        filters = [];
      let patch;
      function matches() {
        return rows.filter((r) => filters.every((fn) => fn(r)));
      }
      function data() {
        const result = matches();
        if (patch) result.forEach((row) => Object.assign(row, patch));
        return result;
      }
      return {
        select() {
          return this;
        },
        eq(k, v) {
          filters.push((row) => row[k] === v);
          return this;
        },
        gt(k, v) {
          filters.push((row) => row[k] > v);
          return this;
        },
        lt(k, v) {
          filters.push((row) => row[k] < v);
          return this;
        },
        is(k, v) {
          filters.push((row) => row[k] === v);
          return this;
        },
        not(k, op, v) {
          filters.push((row) => row[k] !== v);
          return this;
        },
        order() {
          return this;
        },
        limit() {
          return this;
        },
        maybeSingle() {
          return { data: data()[0] };
        },
        single() {
          return { data: data()[0] };
        },
        upsert(row) {
          rows.push({ ...row, created_at: new Date().toISOString() });
          return {};
        },
        update(row) {
          patch = row;
          return this;
        },
        then(resolve) {
          const items = data();
          resolve({ data: items, count: items.length });
        },
      };
    },
    rpc(name, p) {
      if (name === 'unlock_team_preview') {
        if (p.p_test) {
          assert.equal(p.p_amount, 0);
          assert.equal(p.p_session, null);
          records.team_previews[0].test_unlocked_at = new Date().toISOString();
        } else
          records.team_orders.push({
            id: p.p_order,
            user_id: p.p_owner,
            members: p.p_members,
            session_id: p.p_session,
            amount: p.p_amount,
            created_at: new Date().toISOString(),
          });
        return { data: true };
      }
      if (name === 'start_team_preview') {
        assert.equal(p.p_owner, owner);
        if (records.team_previews.length) return { data: null };
        records.team_previews.push({
          id,
          user_id: owner,
          test_unlocked_at: null,
          members: p.p_members,
          created_at: new Date().toISOString(),
        });
        return { data: id };
      }
      assert.equal(
        name,
        trial ? 'claim_team_preview_image' : 'claim_team_image',
      );
      (trial ? records.team_preview_images : records.team_images).push({
        order_id: p.p_order,
        slot: p.p_slot,
        lease: p.p_lease,
      });
      return { data: 'claimed' };
    },
  };
  const sessions = {
    create(opts) {
      calls++;
      session = {
        ...opts,
        id: 'cs',
        amount_total: opts.line_items[0].price_data.unit_amount,
        currency: opts.line_items[0].price_data.currency,
        payment_status: 'unpaid',
        status: 'open',
        url: 'https://checkout.stripe.com/fixture',
      };
      return session;
    },
    retrieve() {
      return session;
    },
  };
  const imports = {
    '@/lib/team-test': load('lib/team-test'),
    stripe: {
      default: class {
        checkout = { sessions };
      },
    },
    sharp: { default: sharp },
    '@/lib/watermark': load('lib/watermark', {
      sharp: { default: sharp },
      fs: { default: fs },
      path: { default: require('node:path') },
    }),
    '@/lib/team': team,
    '@/lib/team-payment': team,
    '@/lib/team-portrait': {
      teamMember(photo) {
        assert.match(photo, /^data:image\/jpeg;base64,/);
        if (trial) return { image: clean, fallback: false };
        return { image: 'avatar' + ++generated, fallback: false };
      },
      teamPortrait(images) {
        if (trial) {
          assert.deepEqual(images, [clean, clean]);
          return { image: clean, fallback: false };
        }
        assert.deepEqual(images, ['avatar1', 'avatar2']);
        return { image: 'group', fallback: false };
      },
    },
    '@/lib/supabase/server': {
      createClient: () => ({ auth: { getUser: () => ({ data: { user } }) } }),
      createServiceClient: () => db,
    },
  };
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture';
  process.env.GEMINI_API_KEY = 'fixture';
  process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  const api = (name) => {
    const handler = load('pages/api/' + name + '/team', imports).default;
    return (body) =>
      handler(
        {
          body,
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        },
        {
          setHeader() {},
          status(n) {
            return { end: () => n };
          },
          json: (v) => v,
        },
      );
  };
  imports['@/lib/team-preview'] = load('lib/team-preview', {
    sharp: { default: sharp },
    './watermark': imports['@/lib/watermark'],
  });
  const pay = api('stripe'),
    ai = api('ai');
  const buy = { action: 'checkout', id, locale: 'zh', members: 2, amount: 1 };
  const jpg = await sharp({
    create: { width: 100, height: 100, channels: 3, background: 'white' },
  })
    .jpeg()
    .toBuffer();
  const photo = 'data:image/jpeg;base64,' + jpg.toString('base64');
  const start = { action: 'preview', members: 2, consent: true };
  assert.equal(await pay(buy), 403);
  assert.equal(await pay({ ...start, consent: false }), 400);
  assert.equal((await pay(start)).preview.id, id);
  assert.equal(await pay(start), 429);
  assert.equal(await pay(buy), 409);
  assert.equal(await pay({ ...buy, members: 6 }), 403);
  assert.equal(calls, 0);
  const sample = { id, slot: 0, preview: true };
  assert.equal(await ai({ ...sample, slot: 3, photo }), 403);
  assert.equal(await ai({ ...sample, preview: false }), 403);
  for (const slot of [0, 1, 2]) {
    const result = await ai({
      ...sample,
      slot,
      photo: slot < 2 ? photo : undefined,
    });
    const width = slot === 2 ? 640 : 320;
    const buffer = Buffer.from(result.image.split(',')[1], 'base64');
    assert.equal((await sharp(buffer).metadata()).width, width);
    assert.notEqual(result.image, clean);
    assert.ok((await sharp(buffer).stats()).channels[0].min < 255);
    if (slot < 2) {
      // On the white fixture every dark pixel is part of the watermark.
      const pixels = await sharp(buffer)
        .removeAlpha()
        .greyscale()
        .raw()
        .toBuffer();
      const radius = width / 2;
      for (let i = 0; i < pixels.length; i++) {
        if (pixels[i] < 250) {
          const x = i % width;
          const y = Math.floor(i / width);
          assert.ok(Math.hypot(x - radius, y - radius) < radius);
          assert.ok(y > radius && x < width * 0.82);
        }
      }
    }
    assert.equal((await ai({ ...sample, slot })).image, result.image);
  }
  const watermark = imports['@/lib/watermark'];
  const applyWatermark = watermark.addWatermark;
  watermark.addWatermark = async (image) => image;
  assert.equal(await ai(sample), 503);
  watermark.addWatermark = applyWatermark;
  const list = await pay({ action: 'list' });
  assert.deepEqual(list.ready, [0, 1, 2]);
  assert.ok(!JSON.stringify(list).includes('base64'));
  user = { id: crypto.randomUUID() };
  assert.equal(await ai(sample), 403);
  assert.equal(await pay(buy), 403);
  user = { id: owner };
  const draft = records.team_previews[0],
    time = draft.created_at;
  draft.created_at = new Date(Date.now() - 86401000).toISOString();
  assert.equal(await ai(sample), 403);
  assert.equal(await pay(buy), 403);
  draft.created_at = time;
  const oldEnv = process.env.VERCEL_ENV;
  const unlock = { ...buy, action: 'unlock_test' };
  try {
    process.env.VERCEL_ENV = 'preview';
    user = { id: owner, email_confirmed_at: time };
    assert.equal(await pay({ ...unlock, tester: true }), 403);
    records.team_preview_testers.push({ user_id: owner });
    assert.equal((await pay({ action: 'list' })).tester, true);
    assert.equal(await ai({ id, slot: 0, test: true }), 403);
    assert.equal(await pay(buy), 409);
    assert.deepEqual(await pay(unlock), { unlocked: true });
    assert.equal(calls, 0);
    assert.equal(records.team_orders.length, 0);
    assert.equal((await pay({ id, action: 'status' })).order.test, true);
    assert.equal((await ai({ id, slot: 0, test: true })).image, clean);
    assert.equal(await ai({ id, slot: 0 }), 403);
    assert.equal(await ai(sample), 403);
    assert.equal((await pay({ action: 'list' })).nextPreview, null);
    user = { id: owner };
    assert.equal(await pay(unlock), 403);
    user = { id: owner, email_confirmed_at: time };
    process.env.VERCEL_ENV = 'production';
    assert.equal((await pay({ action: 'list' })).tester, true);
    assert.deepEqual(await pay(unlock), { unlocked: true });
    assert.equal(await pay(buy), 409);
    assert.equal((await ai({ id, slot: 0, test: true })).image, clean);
    assert.equal(calls, 0);
    assert.equal(records.team_orders.length, 0);
    user = { id: crypto.randomUUID(), email_confirmed_at: time };
    assert.equal(await pay({ ...unlock, tester: true, user_id: owner }), 403);
    assert.equal(await ai({ id, slot: 0, test: true }), 403);
    user = { id: owner };
    assert.equal(await pay(unlock), 403);
    user = { id: owner, email_confirmed_at: time };
    process.env.VERCEL_ENV = 'development';
    assert.equal(await pay(unlock), 403);
    process.env.VERCEL_ENV = 'production';
    records.team_preview_testers.length = 0;
    assert.equal(await pay(unlock), 403);
    assert.equal(await ai({ id, slot: 0, test: true }), 403);
    assert.equal(await pay({ id, action: 'status' }), 404);
  } finally {
    draft.test_unlocked_at = null;
    records.team_preview_testers.length = 0;
    if (oldEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = oldEnv;
  }
  // Exercise legacy paid orders without saved images.
  trial = false;
  const res = await pay(buy);
  assert.equal(res.url, session.url);
  assert.equal(session.line_items[0].price_data.unit_amount, 499);
  assert.equal(records.team_orders[0].amount, 499);
  assert.match(session.success_url, new RegExp('/zh/team[?]order=' + id + '$'));
  session.amount_total = 999;
  assert.equal((await pay(buy)).url, null);
  session.amount_total = 499;
  assert.equal((await pay(buy)).url, res.url);
  assert.equal(calls, 1);
  assert.equal(await ai({ id, slot: 0 }), 403);
  Object.assign(session, {
    payment_status: 'paid',
    payment_intent: 'pi',
    amount_total: 999,
  });
  // Even a valid legacy price cannot settle a new, lower-priced order.
  assert.equal(await pay({ id, action: 'status' }), 503);
  assert.ok(!records.team_orders[0].paid_at);
  session.amount_total = 499;
  const paid = await pay({ id, action: 'status' });
  assert.equal(paid.order.members, 2);
  assert.equal(paid.order.amount, 499);
  assert.equal(await ai({ id, slot: 0, photo: 'bad' }), 400);
  assert.equal((await ai({ id, slot: 0, photo })).image, 'avatar1');
  assert.equal((await ai({ id, slot: 0 })).image, 'avatar1');
  assert.equal((await ai({ id, slot: 1, photo })).image, 'avatar2');
  assert.equal((await ai({ id, slot: 2 })).image, 'group');
  assert.equal(generated, 2);
  assert.equal(JSON.stringify(records).includes('image/jpeg'), false);
  assert.deepEqual((await pay({ id, action: 'status' })).ready, [0, 1, 2]);
  user = { id: crypto.randomUUID() };
  assert.equal(await ai({ id, slot: 0 }), 403);
  assert.equal(await pay({ id, action: 'status' }), 404);
  user = null;
  assert.equal(await ai({ id, slot: 1 }), 401);
  assert.equal(await pay(buy), 401);
});

test('private preview limits, checkout snapshot and payment unlock for small and large teams', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema auth; create table auth.users(id uuid primary key);create role anon;create role authenticated;create role service_role bypassrls;
 create schema cron;create function cron.schedule(text,text,text) returns int language sql as $$select 1$$;`);
    for (const file of [
      '20261221160000_team_orders',
      '20261228090000_team_previews',
      '20270101030000_small_team_price',
    ]) {
      await db.exec(
        fs.readFileSync('supabase/migrations/' + file + '.sql', 'utf8'),
      );
    }
    const scalar = async (sql) =>
      Object.values((await db.query(sql)).rows[0])[0];
    for (const role of ['anon', 'authenticated']) {
      for (const table of [
        'team_previews',
        'team_preview_images',
        'team_preview_testers',
      ]) {
        assert.equal(
          await scalar(
            `select has_table_privilege('${role}','${table}','select')`,
          ),
          false,
        );
      }
      assert.equal(
        await scalar(
          `select has_function_privilege('${role}','start_team_preview(uuid,int)','execute')`,
        ),
        false,
      );
    }
    for (const n of [2, 3, 4, 5, 6, 15]) {
      const owner = crypto.randomUUID();
      await db.exec(
        `reset role; insert into auth.users values ('${owner}'); set role service_role;`,
      );
      const start = () => scalar(`select start_team_preview('${owner}',${n})`);
      const id = await start();
      assert.ok(id);
      assert.equal(await start(), null);
      const count = Math.min(n, 3);
      const claim = (slot, user = owner, preview = true) =>
        scalar(
          `select claim_team_${
            preview ? 'preview_' : ''
          }image('${id}','${user}',${slot},gen_random_uuid())`,
        );
      assert.equal(await claim(0, crypto.randomUUID()), 'invalid');
      assert.equal(await claim(count + 1), 'invalid');
      assert.equal(await claim(count), 'incomplete');
      const checkout = () =>
        scalar(
          `select unlock_team_preview('${id}','${owner}',${n},'cs_${n}',${
            n <= 5 ? 499 : 1999
          },false)`,
        );
      assert.equal(await checkout(), false);
      for (let i = 0; i <= count; i++) {
        assert.equal(await claim(i), 'claimed');
        assert.equal(await claim(i), 'busy');
        if (i === 0) {
          await db.exec(
            `update team_preview_images set lease=null, attempts=3 where order_id='${id}'`,
          );
          assert.equal(await claim(i), 'limit');
        }
        await db.exec(
          `update team_preview_images set lease=null,image='data:image/png;base64,aGVsbG8h' where order_id='${id}' and slot=${i}`,
        );
        assert.equal(await claim(i), 'ready');
      }
      assert.equal(await checkout(), true);
      assert.equal(await checkout(), true);
      assert.equal(await claim(0, owner, false), 'invalid');
      assert.deepEqual(
        await scalar(
          `select array_agg(slot order by slot) from team_images where order_id='${id}'`,
        ),
        n === 3 ? [0, 1, 2, 3] : [0, 1, 2],
      );
      await db.exec(
        `reset role;update team_previews set created_at=now()-interval '25 hours' where id='${id}';set role service_role;`,
      );
      assert.equal(await claim(0), 'invalid');
      assert.ok(await start());
      await db.exec(
        `reset role;delete from team_previews where id='${id}';set role service_role; update team_orders set payment_intent='pi_${n}' where id='${id}';`,
      );
      assert.equal(await claim(0, owner, false), 'ready');
      assert.equal(
        await claim(n, owner, false),
        n <= 3 ? 'ready' : 'incomplete',
      );
      if (n > 3) assert.equal(await claim(3, owner, false), 'claimed');
    }
    for (const n of [2, 3, 6, 15]) {
      const owner = crypto.randomUUID();
      await db.exec(
        `reset role;insert into auth.users values ('${owner}');set role service_role`,
      );
      const id = await scalar(`select start_team_preview('${owner}',${n})`);
      const unlock = () =>
        scalar(
          `select unlock_team_preview('${id}','${owner}',${n},null,0,true)`,
        );
      const claim = (slot) =>
        scalar(
          `select claim_team_preview_image('${id}','${owner}',${slot},gen_random_uuid(),true)`,
        );
      await assert.rejects(
        db.exec(`insert into team_preview_testers values ('${owner}')`),
        /permission denied/,
      );
      assert.equal(await unlock(), false);
      await db.exec(
        `reset role;insert into team_preview_testers values ('${owner}');set role service_role`,
      );
      assert.equal(await unlock(), false);
      assert.equal(await claim(0), 'invalid');
      await db.exec(
        `insert into team_preview_images(order_id,slot,image) select '${id}',i,'data:image/png;base64,aGVsbG8h' from generate_series(0,${Math.min(
          n,
          3,
        )}) i`,
      );
      assert.equal(await unlock(), true);
      assert.equal(await unlock(), true);
      assert.equal(
        await scalar(
          `select count(*)::int from team_orders where user_id='${owner}'`,
        ),
        0,
      );
      assert.equal(await claim(0), 'ready');
      assert.equal(await claim(n), n > 3 ? 'incomplete' : 'ready');
      if (n > 3) assert.equal(await claim(3), 'claimed');
      assert.ok(await scalar(`select start_team_preview('${owner}',${n})`));
      await db.exec(
        `reset role;delete from team_preview_testers where user_id='${owner}';set role service_role`,
      );
      assert.equal(await claim(0), 'invalid');
    }
  } finally {
    await db.close();
  }
});

test('round previews remove excess headroom without changing group framing', async () => {
  const sharp = require('sharp');
  const { watermarkedPreview } = load('lib/team-preview', {
    sharp: { default: sharp },
    './watermark': load('lib/watermark', {
      sharp: { default: sharp },
      fs: { default: fs },
      path: { default: require('node:path') },
    }),
  });
  const png = await sharp({
    create: { width: 640, height: 640, channels: 3, background: 'white' },
  })
    .composite([
      {
        input: {
          create: { width: 240, height: 320, channels: 3, background: 'black' },
        },
        top: 320,
        left: 200,
      },
    ])
    .png()
    .toBuffer();
  const input = 'data:image/png;base64,' + png.toString('base64');
  for (const group of [false, true]) {
    const output = await watermarkedPreview(input, group);
    const { data, info } = await sharp(
      Buffer.from(output.split(',')[1], 'base64'),
    )
      .removeAlpha()
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const first = data.findIndex((v) => v < 128) / info.width;
    assert.equal(info.width, group ? 640 : 320);
    if (group) assert.equal(Math.floor(first), 320);
    else assert.ok(first > 0 && first < 100);
  }
});
