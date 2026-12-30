const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const sharp = require('sharp');
const models = require('./team-helper.cjs').load('lib/avatar-models');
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
    (n) =>
      ({ sharp, './avatar-models': models, '@google/genai': { GoogleGenAI } }[
        n
      ]),
    { env: { GEMINI_API_KEY: 'fixture', AVATAR_LEGACY_ONLY: String(legacy) } },
  );
  return { ...api, calls };
}
test('personal photos and text use 3.1 Lite and photo bytes stay outside the prompt', async () => {
  const { calls, generateAvatar } = fixture();
  await generateAvatar('photo2avatar', 'data:image/jpeg;base64,YWJj', 'free');
  await generateAvatar('text2avatar', 'curly hair', 'paid');
  assert.deepEqual(
    calls.map((c) => c.model),
    ['gemini-3.1-flash-lite-image', 'gemini-3.1-flash-lite-image'],
  );
  const parts = calls[0].contents[0].parts;
  assert.equal(parts[1].inlineData.data, 'YWJj');
  assert.ok(!parts[0].text.includes('YWJj'));
  assert.match(calls[1].contents[0].parts[0].text, /curly hair/);
  assert.equal(calls[1].config.imageConfig.aspectRatio, '1:1');
});
test('personal and team generations fall back to 2.5 only once on unavailability', async () => {
  const classic = 'gemini-2.5-flash-image';
  const lite = 'gemini-3.1-flash-lite-image';
  const flash = 'gemini-3.1-flash-image';
  for (const [mode, tier, primary, backup] of [
    ['photo2avatar', 'free', lite, classic],
    ['photo2avatar', 'paid', lite, classic],
    ['photo2avatar', 'team', flash, classic],
    ['text2avatar', 'free', lite, classic],
    ['text2avatar', 'paid', lite, classic],
  ]) {
    const f = fixture([503]);
    const result = await f.generateAvatar(mode, 'test', tier);
    assert.match(result.image, /^data:image\/png;base64,/);
    assert.equal(result.generation.model, backup);
    assert.equal(result.generation.mode, mode);
    assert.equal(result.generation.fallback, true);
    assert.ok(result.generation.elapsedMs >= 0);
    assert.deepEqual(
      f.calls.map((c) => c.model),
      [primary, backup],
    );
    const unavailable = fixture([404, 503]);
    await assert.rejects(unavailable.generateAvatar(mode, 'test', tier));
    assert.equal(unavailable.calls.length, 2);
  }
});
test('no retry on rejected inputs or in forced 2.5 mode', async () => {
  const denied = fixture([400]);
  await assert.rejects(denied.generateAvatar('text2avatar', 'test', 'free'));
  assert.equal(denied.calls.length, 1);
  const forcedText = fixture([], true);
  const forcedResult = await forcedText.generateAvatar(
    'text2avatar',
    'test',
    'paid',
  );
  assert.equal(forcedResult.generation.fallback, false);
  assert.equal(forcedResult.generation.model, models.legacy);
  assert.equal(forcedText.calls[0].model, 'gemini-2.5-flash-image');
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

test('original personal prompts keep the same fixed instructions across tiers', async () => {
  const f = fixture();
  const text = '女生戴着圆框眼镜，别着星星发夹。';
  for (const tier of ['free', 'paid']) {
    for (const [mode, input] of [
      ['text2avatar', text],
      ['photo2avatar', 'data:image/jpeg;base64,YWJj'],
    ]) {
      const { generation } = await f.generateAvatar(mode, input, tier);
      assert.deepEqual(generation, {
        mode,
        model: models.lite,
        fallback: false,
        elapsedMs: generation.elapsedMs,
      });
      assert.ok(Number.isInteger(generation.elapsedMs));
    }
  }
  const parts = f.calls.map((c) => c.contents[0].parts);
  assert.deepEqual(parts[0], parts[2]);
  assert.deepEqual(parts[1], parts[3]);
  assert.equal(parts[0].length, 1);
  assert.equal(parts[1].length, 2);
  assert.ok(parts[0][0].text.endsWith('User description: ' + text));
  assert.match(
    parts[1][0].text,
    /Keep the person's key facial features recognizable but simplified/,
  );
  for (const p of parts) {
    assert.match(p[0].text, /Cartoon proportions with slightly larger head/);
    assert.match(p[0].text, /Head and shoulders composition only/);
    assert.doesNotMatch(
      p[0].text,
      /Note:|portrait edits|Character description|SECOND image/,
    );
  }
});
test('team portraits keep their own group style and model', async () => {
  const f = fixture();
  await f.generateAvatar('photo2avatar', 'data:image/jpeg;base64,YWJj', 'team');
  assert.equal(f.calls[0].model, 'gemini-3.1-flash-image');
  assert.match(
    f.calls[0].contents[0].parts[0].text,
    /A friendly studio teammate/,
  );
});

test('both attempts in a preview share a deadline, with no call after expiry', async () => {
  const { generateAvatar, calls } = fixture([503]);
  await generateAvatar('text2avatar', 'test', 'free', Date.now() + 45000);
  assert.equal(calls.length, 2);
  const times = calls.map((call) => call.config.httpOptions.timeout);
  assert.ok(times[0] <= 45000 && times[1] <= times[0] && times[1] > 0);
  await assert.rejects(
    generateAvatar('text2avatar', 'test', 'free', Date.now() - 1),
  );
  assert.equal(calls.length, 2);
});
