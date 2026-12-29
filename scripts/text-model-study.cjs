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
const examples = require('../public/locales/zh/common.json').ai.examples;
const inputs = [examples.prompt1, examples.prompt2, examples.prompt3];
const variants = {
  25: 'gemini-2.5-flash-image',
  31: 'gemini-3.1-flash-image',
  lite: 'gemini-3.1-flash-lite-image',
};
const hash = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
async function run() {
  if (!process.env.GEMINI_API_KEY) throw Error('No preview configuration');
  const client = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { retryOptions: { attempts: 1 } },
  });
  const output = {
    inputs,
    models: variants,
    prompts: inputs.map((input) => api.avatarPrompt('text2avatar', input, {})),
    records: {},
  };
  async function draw(row, key) {
    const model = variants[key],
      id = row + 1 + '-' + key;
    const start = Date.now();
    try {
      const response = await client.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: output.prompts[row] }] }],
        config: {
          responseModalities: ['IMAGE'],
          imageConfig: {
            aspectRatio: '1:1',
            ...(key === '31' ? { imageSize: '1K' } : {}),
          },
        },
      });
      const ms = Date.now() - start;
      const part = response.candidates?.[0]?.content?.parts?.find(
        (p) => !p.thought && p.inlineData?.mimeType?.startsWith('image/'),
      );
      if (!part) throw Error('No output');
      const png = Buffer.from(
        (await api.avatarPng(part.inlineData.data)).split(',')[1],
        'base64',
      );
      const { width, height } = await sharp(png).metadata();
      const chunks = png.toString('base64').match(/.{1,28000}/g);
      chunks.forEach((str, i) =>
        fs.writeFileSync('public/study-' + id + '-' + i + '.txt', str),
      );
      fs.writeFileSync('public/study-' + id + '.png', png);
      output.records[id] = {
        model,
        version: response.modelVersion || null,
        ms,
        width,
        height,
        chunks: chunks.length,
        sha: hash(png),
      };
      console.log(
        'TEXT_STUDY',
        id,
        model,
        response.modelVersion || '-',
        width,
        height,
        ms,
        chunks.length,
      );
    } catch (err) {
      output.records[id] = { model, failed: true, status: err.status || 0 };
      console.log('TEXT_STUDY_ERROR', id, err.status || 0, err.name);
    }
  }
  for (let row = 0; row < inputs.length; row++)
    await Promise.all(Object.keys(variants).map((k) => draw(row, k)));
  fs.writeFileSync('public/text-study.json', JSON.stringify(output));
}
if (
  process.env.VERCEL_ENV === 'preview' &&
  process.env.VERCEL_GIT_COMMIT_REF === 'preview/text-models-25-31'
)
  run().catch(() => process.exit(1));
