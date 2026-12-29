const fs = require('node:fs');
const crypto = require('node:crypto');
const ts = require('typescript');
const sharp = require('sharp');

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
async function verify(){
  if (!process.env.GEMINI_API_KEY || process.env.USE_MOCK_AI === 'true') throw Error('Missing preview API');
  const example = require('../public/locales/zh/common.json').ai.examples.prompt1;
  const image=await api.generateAvatar('text2avatar',example,'free');
  const png=Buffer.from(image.split(',')[1],'base64');
  const info=await sharp(png).metadata();
  if(info.width!==1024 || info.height!==1024 || info.format!=='png')throw Error('Bad portrait');
  console.log('Verified portrait',info.width,info.height);
  const sample=await sharp(png).resize(560,560).webp({quality:94}).toBuffer();
  fs.writeFileSync('public/lite-text-0.txt',sample.toString('base64'));
  console.log('Verified sample',crypto.createHash('sha256').update(sample).digest('hex'));
}
if(process.env.VERCEL_ENV==='preview' && process.env.VERCEL_GIT_COMMIT_REF==='preview/verify-text-lite')
  verify().catch(()=>{console.error('Verification failed');process.exit(1)});
