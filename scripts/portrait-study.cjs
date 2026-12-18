const fs = require('node:fs');
const crypto = require('node:crypto');
const ts = require('typescript');
const sharp = require('sharp');
const { GoogleGenAI } = require('@google/genai');
const api = {};
const compiled = ts.transpileModule(
  fs.readFileSync('src/lib/gemini.ts', 'utf8'),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  },
);
new Function('exports', 'require', compiled.outputText)(api, require);
const base = `Transform this photo into a Notion Avatar style illustration with these exact characteristics:
- Pure black and white color scheme only
- Simple black outline strokes for facial contours
- Solid black fill for hair (no gradients, no strokes)
- Minimalist facial features: simple shapes for eyes, single line for nose, simple curve for mouth
- Pure white background (#ffffff) - MUST be solid white, no other colors, no gradients, no transparency
- Cartoon proportions with slightly larger head
- Completely flat design with NO shadows or gradients
- Slight hand-drawn imperfection in lines
- Head and shoulders composition only
- Keep the person's key facial features recognizable but simplified`;
const smile = `Transform this photo into a Notion Avatar style illustration with these exact characteristics:
- Pure black and white color scheme only
- Simple black outline strokes for facial contours
- Solid black fill for hair (no gradients, no strokes)
- Minimalist facial features: small upright oval eyes, softly arched relaxed brows, a tiny nose mark, and a gentle closed smile drawn as one short shallow upward curve. No teeth, extra lip lines or cheek creases
- Pure white background (#ffffff) - MUST be solid white, no other colors, no gradients, no transparency
- Cartoon proportions with slightly larger head
- Completely flat design with NO shadows or gradients
- Slight hand-drawn imperfection in lines
- Head and shoulders composition only
- Keep the person's key facial features recognizable but simplified`;
const prompts = { E:base, F:smile, G:smile };
async function render() {
  const response = await fetch(
    'https://uclqvnpqvartezdtmgpn.supabase.co/storage/v1/object/public/static-resource/ai-image-demo1-original.png',
  );
  const photo = Buffer.from(await response.arrayBuffer());
  const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
  if (
    !response.ok ||
    hash(photo) !==
      'd415431632004327335005a38b3e4ce2f6391ab9107272084e1d0f5bd6d11519'
  )
    throw Error('Source changed');
  const data = (await sharp(photo).jpeg({ quality: 80 }).toBuffer()).toString(
    'base64',
  );

  const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const record = {};
  async function draw(key) {
 const model=key==='G'?'gemini-3.1-flash-image':'gemini-2.5-flash-image';
    const started = Date.now();
    try {
      const r = await client.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompts[key] },
              { inlineData: { mimeType: 'image/jpeg', data } },
            ],
          },
        ],
        config: {
          responseModalities: ['IMAGE'],
          imageConfig: { aspectRatio: '1:1' },
        },
      });
      const part = r.candidates?.[0]?.content?.parts?.find(
        (p) => !p.thought && p.inlineData?.mimeType?.startsWith('image/'),
      );
      if (!part) throw Error('No image');
      const png = Buffer.from(
        (await api.avatarPng(part.inlineData.data)).split(',')[1],
        'base64',
      );
      const image = await sharp(png)
        .resize(600, 600)
        .webp({ quality: 91 })
        .toBuffer();
      const chunks = image.toString('base64').match(/.{1,15500}/g);
      chunks.forEach((str, j) =>
        fs.writeFileSync('public/candidate-' + key + j + '.txt', str),
      );
      fs.writeFileSync('public/portrait-' + key + '.png', png);
      record[key] = {
        model: r.modelVersion || model,
        ms: Date.now() - started,
        n: chunks.length,
        sha: hash(image),
      };
    } catch (e) {
      record[key] = { failed: true, status: e.status || 0 };
    }
  }
  for (const pair of [
    ['E', 'F'],
    ['G'],
  ])
    await Promise.all(pair.map(draw));
  fs.writeFileSync('public/portraits.json', JSON.stringify(record));
}
if (
  require.main === module &&
  process.env.VERCEL_ENV === 'preview' &&
  process.env.VERCEL_GIT_COMMIT_REF === 'preview/portrait-smile-study'
)
  render().catch(() => process.exit(1));
