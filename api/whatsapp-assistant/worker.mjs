import {lifecycleAdminPreview} from './lifecycle.mjs';
import {origin,path,updateTemplate,probe,candidateProbe,switchRoute} from './meta.mjs';
import {checkChallenge,receive} from './inbound.mjs';
import {sql,recover,billing} from './store.mjs';
import {staff,inbox,approved} from './staff.mjs';
import {serveDemo,transfer,studio} from './gallery.mjs';
import {respond} from './sales.mjs';
const plain=(s,status=200)=>new Response(s,{status,headers:{'Cache-Control':'no-store','Content-Type':'text/plain','X-Content-Type-Options':'nosniff'}});
// Routing is restricted to the number verified by a read-only Graph lookup.
async function routed(e){
 const conf=await sql(e,"SELECT value FROM control WHERE key='matched_phone'").first();
 const parsed=JSON.parse(conf?.value||'{}');
 const allowed=parsed.number===e.TARGET_NUMBER && parsed.id===e.LOOKUP_ID && parsed.app===e.META_TARGET_APP &&
  parsed.account===e.WABA_ID && !!e.META_CANDIDATE_APP_SECRET && !!e.WHATSAPP_CANDIDATE_TOKEN;
 return {...e,META_APP_SECRET:e.META_CANDIDATE_APP_SECRET?.trim(),WHATSAPP_ACCESS_TOKEN:e.WHATSAPP_CANDIDATE_TOKEN?.trim(),
  PHONE_ID:allowed?parsed.id:'',SINCE:parsed.since||0};
}
async function check(e){
 await Promise.all([probe(e),candidateProbe(e)]);
 await switchRoute(e);
 const task=await sql(e,"UPDATE control SET value='running' WHERE key='billing_template' AND value IN ('submit','lookup') RETURNING key").first();
 if(task){
  const active=await routed(e);
  const allow=await sql(e,"DELETE FROM control WHERE key='billing_submit_once' AND value='yes' RETURNING key").first();
  const result=active.PHONE_ID?await updateTemplate(active,!!allow).catch(()=>({status:'unconfirmed'})):{status:'offline'};
  await sql(e,"UPDATE control SET value=? WHERE key='billing_template'",JSON.stringify(result)).run();
 }
 const catalogue=await sql(e,"UPDATE control SET value='running' WHERE key='catalog_check' AND value='pending' RETURNING key").first();
 if(catalogue){
  const result=await approved(await routed(e)).then(rows=>({count:rows.length,usable:rows.filter(x=>x.supported).length,categories:[...new Set(rows.map(x=>x.category))]})).catch(()=>({error:'lookup'}));
  await sql(e,"UPDATE control SET value=? WHERE key='catalog_check'",JSON.stringify(result)).run();
 }
 const test=await sql(e,"UPDATE control SET value='running' WHERE key='test' AND value='pending' RETURNING key").first();
 if(test){
  const results=[];
  const chat={category:'',state:'bot',lang:'en',step:'',brand:''};
  for(const input of ['I have a salon in Bulawayo','Bloom Studio','Braids and nails','WhatsApp','8am to 6pm','Yes','Yes please']){
   const r=await respond(e,chat,{input,kind:'text'},[]);
   results.push([r.model,r.output]);
  }
  await sql(e,"UPDATE control SET value=? WHERE key='test'").bind(JSON.stringify(results)).run();
 }
}
export default {
 async fetch(req,e,ctx){
  const url=new URL(req.url);
  if(url.href==='https://studio.internal/create'&&req.method==='POST')return studio(req,e);
  if(url.href==='https://transfer.internal/billing'&&req.method==='POST')return billing(req,await routed(e));
  if(url.href==='https://transfer.internal/lifecycle'&&req.method==='POST')return lifecycleAdminPreview(req,e);
  if(url.href==='https://transfer.internal/draft'&&req.method==='POST')return transfer(req,e);
  if(url.origin!==origin || !e.TARGET_NUMBER)return plain('',404);
  if(url.pathname.startsWith(path+'/demo/'))return serveDemo(e,req,url,ctx);
  if(url.pathname===path || url.pathname===path+'/websites'){
   if(req.method==='GET')return checkChallenge(url.searchParams,e.WHATSAPP_VERIFY_TOKEN);
   if(req.method==='POST'){
    const active=await routed(e);
    if(url.pathname===path)return receive(req,{...e,LEGACY_ONLY:true},ctx);
    if(!active.PHONE_ID)return plain('',503);
    return receive(req,active,ctx);
   }
   return plain('',405);
  }
  if(url.pathname===path+'/inbox'&&req.method==='GET')return inbox();
  if(url.pathname===path+'/inbox/api'){
   try{return await staff(req,await routed(e),ctx)}catch{return plain('',400)}
  }
  if(url.pathname===path+'/health'&&req.method==='GET'){
   ctx.waitUntil(check(e));return plain('ready');
  }
  return plain('',404);
 },
 async queue(batch,e){await recover(await routed(e),batch.messages.some(m=>m.body==='cleanup'))}
}
