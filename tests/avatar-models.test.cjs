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
    (n) => (n === '@google/genai' ? { GoogleGenAI } : require(n)),
    {
      cwd: process.cwd,
      env: { GEMINI_API_KEY: 'fixture', AVATAR_LEGACY_ONLY: String(legacy) },
    },
  );
  return { ...api, calls };
}
test('authenticated tier selects model and photo bytes stay outside prompt', async () => {
  const { calls, generateAvatar } = fixture();
  await generateAvatar('photo2avatar', 'data:image/jpeg;base64,YWJj', false);
  await generateAvatar('text2avatar', 'curly hair', true);
  assert.deepEqual(
    calls.map((c) => c.model),
    ['gemini-3.1-flash-lite-image', 'gemini-3.1-flash-image'],
  );
  const parts = calls[0].contents[0].parts;
  assert.equal(parts[1].inlineData.data, 'YWJj');
  assert.equal(
    parts[2].inlineData.data,
    fs.readFileSync('src/lib/ink-samples.png', 'base64'),
  );
  assert.equal(calls[1].contents[0].parts.length, 1);
  assert.ok(!parts[0].text.includes('YWJj'));
  assert.match(calls[1].contents[0].parts[0].text, /curly hair/);
  assert.equal(calls[1].config.imageConfig.aspectRatio, '1:1');
});
test('one legacy fallback on unavailable, no retry on rejected inputs, manual rollback', async () => {
  const f = fixture([503]);
  await f.generateAvatar('text2avatar', 'test', false);
  assert.equal(f.calls[1].model, 'gemini-2.5-flash-image');
  const denied = fixture([400]);
  await assert.rejects(denied.generateAvatar('text2avatar', 'test', false));
  assert.equal(denied.calls.length, 1);
  const rollback = fixture([], true);
  await rollback.generateAvatar('text2avatar', 'test', true);
  assert.equal(rollback.calls[0].model, 'gemini-2.5-flash-image');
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

test('photo avatars isolate the silhouette while keeping closed white areas', async () => {
  const source = await sharp(
    Buffer.from(
      '<svg width="64" height="64"><rect width="64" height="64" fill="white"/><circle cx="32" cy="32" r="22" stroke="black" stroke-width="4" fill="white"/></svg>',
    ),
  )
    .png()
    .toBuffer();
  const raw = await fixture().cutout(source);
  const { data: pixels, info } = await sharp(raw)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 4);
  assert.equal(pixels[3], 0);
  assert.equal(pixels[(32 * 64 + 32) * 4 + 3], 255);
});
