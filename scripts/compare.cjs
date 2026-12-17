const fs=require('fs'),ts=require('typescript'),sharp=require('sharp');
function load(file){
 const api={};
 new Function('exports','require',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText)(api,require);
 return api;
}
async function main(){
 if(process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!=='preview/portrait-comparison')return;
 const old=load('scripts/old-avatar.txt'),current=load('src/lib/gemini.ts');
 const desc='A cheerful adult woman with a short wavy dark bob, side part, round wire glasses, a small star hair clip on her left, freckles, a crooked smile and a striped crewneck shirt.';
 const pieces=[];
 const meta=await Promise.all([old,current,current].map(async (api,i)=>{
 const start=Date.now();
 try{
 const out=await api.generateAvatar('text2avatar',desc,i===2);
 const image=Buffer.from(out.split(',')[1],'base64');
 const name=['old','free','paid'][i];
 fs.writeFileSync('public/'+name+'.png',await sharp(image).png().toBuffer());
 for(const size of [300,48]){
 const input=await sharp(image).resize(size,size).flatten({background:'white'}).greyscale().png().toBuffer();
 pieces.push({input,left:i*310+Math.floor((310-size)/2),top:size===300?0:316});
 }
 return {name,ms:Date.now()-start,bytes:image.length}
 }catch(e){return {i,failed:true,status:e.status}}
 }));
 const out=(await sharp({create:{width:930,height:380,channels:3,background:'white'}}).composite(pieces).png({palette:true,colours:32}).toBuffer()).toString('base64');
 const chunks=out.match(/.{1,7500}/g);
 chunks.forEach((chunk,i)=>fs.writeFileSync('public/contact-'+i+'.txt',chunk));
 fs.writeFileSync('public/report.txt',JSON.stringify({meta,count:chunks.length}));
}
main().catch(()=>process.exit(1));
