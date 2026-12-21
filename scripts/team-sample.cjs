// One-off Vercel preview ONLY. Public gallery samples, no user uploads or accounts.
const fs = require('node:fs');
const sharp = require('sharp');
const { createHash } = require('node:crypto');
const { GoogleGenAI } = require('@google/genai');
const ts = require('typescript');
const dir = 'public/team-study';
const model = 'gemini-3.1-flash-image';

function save(name, data) {
  const b64 = data.toString('base64');
  fs.writeFileSync(dir+'/'+name+'.png',data);
  fs.writeFileSync(dir+'/'+name+'.txt',b64);
  return {name,bytes:data.length,digest:createHash('sha256').update(data).digest('hex')};
}

async function main() {
  if (process.env.VERCEL_ENV !== 'preview' ||
      process.env.VERCEL_GIT_COMMIT_REF !== 'preview/team-gemini-sample') return;
  if(!process.env.GEMINI_API_KEY || process.env.USE_MOCK_AI==='true') throw Error('Gemini configuration unavailable');
  fs.mkdirSync(dir,{recursive:true});
  const api = {};
  const src = fs.readFileSync('src/lib/gemini.ts','utf8');
  new Function('exports','require',ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText)(api,require);
  const info={members:[]};
  const write=()=>fs.writeFileSync(dir+'/result.json',JSON.stringify(info));
  const members=await Promise.all([2,1,3].map(async (n,index)=>{
    const r=await fetch('https://uclqvnpqvartezdtmgpn.supabase.co/storage/v1/object/public/static-resource/ai-image-demo'+n+'-original.png');
    if(!r.ok) throw Error('gallery photo unavailable');
    const jpg=await sharp(Buffer.from(await r.arrayBuffer())).rotate().resize({width:1280,height:1280,fit:'inside',withoutEnlargement:true}).jpeg({quality:90}).toBuffer();
    const avatar=await api.generateAvatar('photo2avatar','data:image/jpeg;base64,'+jpg.toString('base64'),true,{
      style:'classic',expression:'smile',framing:'shoulders',
      note:'A friendly studio teammate. Simple black ink, clean rounded strokes, white paper. Keep both shoulders and upper chest. A natural relaxed closed-mouth smile.'
    });
    const data=avatar.split(',')[1];
    info.members[index]=save('member-'+(index+1),Buffer.from(data,'base64'));
    write();
    return {inlineData:{mimeType:'image/png',data}};
  }));
  const client=new GoogleGenAI({apiKey:process.env.GEMINI_API_KEY});
  const text='Draw a single cohesive wide team portrait of exactly the three distinct adults in these three avatar references, in that order left to right. A warm candid studio group photo turned into a minimalist Notion-style black ink illustration. All three are together, standing shoulder-to-shoulder, slightly turned in toward one another, with gentle natural closed smiles. The middle person slightly forward, the other two lean in subtly, adjacent shoulders overlap a little. All three heads about the same size with a little white air above and beside them. Show every full head, hair or hood, neck and shoulders and upper torso down to mid-chest, torsos flow to a shared bottom crop. Keep each face, distinct hairstyle, accessories, headwear, glasses and facial hair true to the corresponding reference. No swapping traits. Unify the portraits with the same confident, slightly irregular rounded black pen strokes, simple lively eyes and brows, small expressive mouths and large solid black ink shapes with fine white gaps. Pure white paper, pure black ink, no gray. No labels, text, decoration, props, scenery, frame, borders, boxes, circles, dividers, shading, hatching, gradients or watermark. One connected illustration, no separate panels.';
  const start=Date.now();
  try {
    const out=await client.models.generateContent({model,contents:[{role:'user',parts:[{text},...members]}],config:{responseModalities:['IMAGE'],imageConfig:{aspectRatio:'16:9',imageSize:'1K'}}});
    const image=out.candidates?.[0]?.content?.parts?.find(p=>!p.thought && p.inlineData?.mimeType?.startsWith('image/'))?.inlineData;
    if(!image) throw Error('no image');
    const buf=Buffer.from(image.data,'base64');
    const png=image.mimeType==='image/png'?buf:await sharp(buf).png().toBuffer();
    info.group={...save('group',png),model:out.modelVersion||model,elapsedMs:Date.now()-start};
    console.info('group_success',info.group.model,info.group.elapsedMs);
  }catch(err){info.failure=Number(err.status)||'no group';}
  write();
}
main().catch(e=>{console.error('Team preview failed',Number(e.status)||0);process.exitCode=1;});
