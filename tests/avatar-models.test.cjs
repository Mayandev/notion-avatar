const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const sharp = require('sharp');
const ts = require('typescript');
const { sealOffer, openOffer } = require('./unlock-helper.cjs');
const code = ts.transpileModule(fs.readFileSync('src/lib/gemini.ts', 'utf8'), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
    esModuleInterop: true,
  },
}).outputText;
const data = fs.readFileSync('public/image/avatar-diff.png').toString('base64');
function fixture(statuses = [], legacy = false) {
  const calls = [];
  class GoogleGenAI {
    models = {
      generateContent: async (req) => {
        calls.push(req);
        const status = statuses.shift();
        if (status) throw { status };
        const inlineData = { mimeType: 'image/png', data };
        return {
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, inlineData: { ...inlineData, data: 'xxx' } },
                  { inlineData },
                ],
              },
            },
          ],
        };
      },
    };
  }
  const api = {};
  new Function('exports', 'require', 'process', code)(
    api,
    (n) => (n === 'sharp' ? sharp : { GoogleGenAI }),
    { env: { GEMINI_API_KEY: 'fixture', AVATAR_LEGACY_ONLY: String(legacy) } },
  );
  return { ...api, calls };
}
test('personal generations use 2.5 at both tiers and photo bytes stay outside prompt', async () => {
  const { calls, generateAvatar } = fixture();
  await generateAvatar('photo2avatar', 'data:image/jpeg;base64,YWJj', 'free');
  await generateAvatar('text2avatar', 'curly hair', 'paid');
  assert.deepEqual(
    calls.map((c) => c.model),
    ['gemini-2.5-flash-image', 'gemini-2.5-flash-image'],
  );
  const parts = calls[0].contents[0].parts;
  assert.equal(parts[1].inlineData.data, 'YWJj');
  assert.ok(!parts[0].text.includes('YWJj'));
  assert.match(calls[1].contents[0].parts[0].text, /curly hair/);
  assert.equal(calls[1].config.imageConfig.aspectRatio, '1:1');
});
test('only retry once on unavailability, keeping the team route and tier-specific backups', async () => {
  const classic = 'gemini-2.5-flash-image';
  const lite = 'gemini-3.1-flash-lite-image';
  const flash = 'gemini-3.1-flash-image';
  for (const [tier, primary, backup] of [
    ['free', classic, lite],
    ['paid', classic, flash],
    ['team', flash, classic],
  ]) {
    const f = fixture([503]);
    await f.generateAvatar('photo2avatar', 'test', tier);
    assert.deepEqual(
      f.calls.map((c) => c.model),
      [primary, backup],
    );
    const unavailable = fixture([404, 503]);
    await assert.rejects(
      unavailable.generateAvatar('text2avatar', 'test', tier),
    );
    assert.equal(unavailable.calls.length, 2);
  }
});
test('no retry on rejected inputs or in forced 2.5 mode', async () => {
  const denied = fixture([400]);
  await assert.rejects(denied.generateAvatar('text2avatar', 'test', 'free'));
  assert.equal(denied.calls.length, 1);
  const forced = fixture([503], true);
  await assert.rejects(forced.generateAvatar('photo2avatar', 'test', 'team'));
  assert.deepEqual(
    forced.calls.map((c) => c.model),
    ['gemini-2.5-flash-image'],
  );
});
test('noisy 2K output fits checkout and decrypts to the identical PNG', async () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture';
  const bytes = await sharp(randomBytes(2048 * 2048 * 3), {
    raw: { width: 2048, height: 2048, channels: 3 },
  })
    .png()
    .toBuffer();
  const png = await fixture().avatarPng(bytes.toString('base64'));
  const offer = sealOffer('user', 'order', png);
  assert.ok(offer && offer.length < 2500 * 1024);
  assert.ok(openOffer('user', offer).image === png);
  const info = await sharp(Buffer.from(png.split(',')[1], 'base64')).metadata();
  assert.deepEqual([info.width, info.height, info.channels], [1024, 1024, 1]);
});

test('Gemini receives the current avatar first, then the photo, without reapplying the original style', async () => {
  const f = fixture();
  await f.generateAvatar(
    'photo2avatar',
    'data:image/jpeg;base64,YWJj',
    'paid',
    { framing: 'shoulders', note: '保留帽兜' },
    'data:image/png;base64,' + data,
  );
  assert.equal(f.calls[0].model, 'gemini-2.5-flash-image');
  const parts = f.calls[0].contents[0].parts;
  assert.match(parts[0].text, /both shoulders and upper chest/);
  assert.match(parts[0].text, /保留帽兜/);
  assert.doesNotMatch(parts[0].text, /confident rounded outlines|YWJj/);
  assert.equal(parts.length, 3);
  assert.equal(parts[1].inlineData.mimeType, 'image/png');
  assert.ok(parts[1].inlineData.data === data);
  assert.equal(parts[2].inlineData.data, 'YWJj');
});

test('text generation applies explicit choices and editing does not repeat the old description', async () => {
  const f = fixture();
  const prompt = f.avatarPrompt('text2avatar', 'round glasses and a hoodie', {
    style: 'bold',
    expression: 'smile',
    framing: 'close',
  });
  assert.match(prompt, /round glasses/);
  assert.match(prompt, /brush outlines/);
  assert.match(prompt, /closed smile/);
  assert.match(prompt, /close-up/);
  assert.match(prompt, /hoodie/);
  assert.doesNotMatch(prompt, /upper chest/);
  const edit = f.avatarPrompt(
    'text2avatar',
    'old description',
    { note: 'thinner glasses' },
    true,
  );
  assert.match(edit, /thinner glasses/);
  assert.doesNotMatch(edit, /upper chest|old description|SECOND image/);
});

test('photo clothing follows the source by default and can be changed with a note alone', () => {
  const { avatarPrompt } = fixture();
  const base = avatarPrompt('photo2avatar', 'photo');
  assert.match(base, /Keep the clothing from the photo/);
  assert.doesNotMatch(base, /hoodie/);
  const edit = avatarPrompt(
    'photo2avatar',
    'photo',
    { note: '换成黑色卫衣' },
    true,
  );
  assert.match(edit, /换成黑色卫衣/);
  assert.doesNotMatch(edit, /Keep the clothing from the photo/);
});

test('classic personal photos simplify the expression while respecting overrides and team style', () => {
  const { avatarPrompt } = fixture();
  const photo = (options) => avatarPrompt('photo2avatar', 'photo', options);
  const classic = photo({});
  assert.equal(classic, photo({ style: 'classic', framing: 'shoulders' }));
  assert.match(classic, /original expression/);
  assert.match(classic, /both shoulders and upper chest/);
  assert.match(classic, /No teeth, extra lip lines/);
  assert.match(photo({ expression: 'smile' }), /gentle closed smile/);
  assert.match(photo({ expression: 'laugh' }), /joyful open laugh/);
  assert.match(photo({ style: 'fine' }), /thin black pen/);
  assert.match(photo({ framing: 'half' }), /waist-up/);
  assert.match(photo({ note: 'add a scarf' }), /add a scarf/);
  assert.match(
    avatarPrompt('photo2avatar', 'photo', {}, false, true),
    /confident rounded outlines/,
  );
});
