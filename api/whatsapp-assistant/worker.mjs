import {origin,path,probe,candidateProbe} from './meta.mjs';
import {checkChallenge,receive} from './inbound.mjs';
import {sql,recover} from './store.mjs';
import {staff,inbox} from './staff.mjs';
import {respond} from './sales.mjs';
const plain=(s,status=200)=>new Response(s,{status,headers:{'Cache-Control':'no-store','Content-Type':'text/plain','X-Content-Type-Options':'nosniff'}});
// Routing is restricted to the number verified by a read-only Graph lookup.
async function routed(e){
 const conf=await sql(e,"SELECT value FROM control WHERE key='matched_phone'").first();
 const parsed=JSON.parse(conf?.value||'{}');
 const allowed=parsed.number===e.TARGET_NUMBER && /^\d+$/.test(parsed.id);
 return {...e,PHONE_ID:allowed?parsed.id:''};
}
async function check(e){
 await Promise.all([probe(e),candidateProbe(e)]);
 const test=await sql(e,"UPDATE control SET value='running' WHERE key='test' AND value='pending' RETURNING key").first();
 if(test){
  const results=[];
  for(const input of ['I want more enquiries for my business. How can a website help?', 'I run a hair salon','Demo: Bloom Studio']){
   const r=await respond(e,{category:'beauty-salon',state:'bot',lang:'en',step:'',brand:''},{input,kind:'text'},[]);
   results.push([r.model,r.output]);
  }
  await sql(e,"UPDATE control SET value=? WHERE key='test'").bind(JSON.stringify(results)).run();
 }
}
export default {
 async fetch(req,e,ctx){
  const url=new URL(req.url);
  if(url.origin!==origin || !e.TARGET_NUMBER)return plain('',404);
  if(url.pathname===path){
   if(req.method==='GET')return checkChallenge(url.searchParams,e.WHATSAPP_VERIFY_TOKEN);
   if(req.method==='POST'){
    const active=await routed(e);
    if(!active.PHONE_ID && !active.TARGET_NUMBER)return plain('',503);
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




