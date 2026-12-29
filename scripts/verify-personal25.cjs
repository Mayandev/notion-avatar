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


  if (!process.env.GEMINI_API_KEY || process.env.USE_MOCK_AI === 'true') throw Error('Missing live model');
  for (const [key,options] of [['classic',{}],['smile',{expression:'smile'}]]) {
  const image = await api.generateAvatar('photo2avatar', 'data:image/jpeg;base64,' + data, 'free', options);
  const buf=Buffer.from(image.split(',')[1],'base64');
  const info=await sharp(buf).metadata();
  if(info.width!==1024 || info.height!==1024 || info.format!=='png')throw Error('Bad portrait');
  console.log('Verified photo', hash(buf), buf.length, info.width, info.height);
  fs.writeFileSync('public/'+key+'.png',buf);
  const sample=await sharp(buf).resize(480,480).webp({quality:90}).toBuffer();
  const parts=sample.toString('base64').match(/.{1,14000}/g);
  parts.forEach((part,i)=>fs.writeFileSync('public/'+key+'-'+i+'.txt',part));
  console.log('Verified sample',key,hash(sample),parts.length);
  }
}
if(process.env.VERCEL_ENV==='preview' && process.env.VERCEL_GIT_COMMIT_REF==='preview/classic-personal-25')
  render().catch(e=>{console.error('Verification failed',e.message.slice(0,75));process.exit(1);});
