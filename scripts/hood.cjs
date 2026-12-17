const fs=require('fs'),ts=require('typescript'),sharp=require('sharp');
const api={};
new Function('exports','require',ts.transpileModule(fs.readFileSync('src/lib/gemini.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText)(api,require);
async function generate(i){
 const isPhoto=i<3;
 let input;
 if(isPhoto){
 const r=await fetch('https://uclqvnpqvartezdtmgpn.supabase.co/storage/v1/object/public/static-resource/ai-image-demo'+1+'-original.png');
 if(!r.ok)throw Error('photo unavailable');
 input='data:image/jpeg;base64,'+(await sharp(Buffer.from(await r.arrayBuffer())).extract({left:210,top:365,width:490,height:490}).jpeg({quality:80}).toBuffer()).toString('base64');
 }
 const out=await api.generateAvatar(isPhoto?'photo2avatar':'text2avatar',input,true);
 const data=await sharp(Buffer.from(out.split(',')[1],'base64')).resize(600,600).webp({quality:91}).toBuffer();
 const chunks=data.toString('base64').match(/.{1,16000}/g);
 chunks.forEach((part,k)=>fs.writeFileSync('public/img'+i+'-'+k+'.txt',part));
 return [chunks.length,require('crypto').createHash('sha256').update(data).digest('hex')];
}
async function main(){
 if(process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!=='preview/ink-series')return;
 const record=[];
 for(const group of [[0,1]])record.push(...await Promise.all(group.map(i=>generate(i).catch(e=>({error:e.message.slice(0,40)})))));
 fs.writeFileSync('public/gallery.txt',JSON.stringify(record));
}
main().catch(()=>process.exit(1));
