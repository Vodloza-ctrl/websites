import {Miniflare} from 'miniflare';
import {readFileSync} from 'node:fs';
import {createHmac,createHash,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {respond,catalog} from './sales.mjs';
import {origin,path} from './meta.mjs';
import {inbox} from './staff.mjs';
const chat={state:'bot',category:'',brand:'',lang:'en',step:''};
async function ask(input,c={...chat},ai=null){
 return (await respond({AI:ai},c,{kind:'text',input},[])).output
}
for(const [category] of catalog)assert.ok((await ask('demo',{...chat,category})).includes('template='+category));
assert.match(await ask('marii'),/pagore/);
assert.match(await ask('malini'),/ngomnyaka/);
assert.match(await ask('Where do I login?'),/dashboard/);
const fakeAI={run:async()=>({response:JSON.stringify({intent:'question',reply:'Show your work with a gallery. What do customers ask for?'})})};
assert.match(await ask('How can I make my business stand out?',undefined,fakeAI),/gallery/);
assert.match(await ask('Can I show my work?',undefined,{run:async()=>({response:{intent:'question',category:'unknown',reply:'Try a photo gallery.'}})}),/gallery/);
assert.match(await ask('Can I show my work?',undefined,{run:async()=>({response:'Use a portfolio.'})}),/portfolio/);
assert.doesNotMatch(await ask('bad',undefined,{run:async()=>({response:'{"reply":"visit https://foo.example now"}'})}),/foo\.example/);
const html=await inbox().text();
new Function(html.match(/<script [^>]+>([\s\S]*)<\/script>/)[1]);
console.log('Templates, languages, dashboard links, AI guard and inbox script passed');
const secret='s'.repeat(40), sender='15550000001',pid='1234',url=origin+path,sent=[];
const mf=new Miniflare({modules:true,scriptPath:'worker.mjs',compatibilityDate:'2025-09-01',d1Databases:['DB'],queueProducers:{RECOVERY:'recovery'},
 bindings:{TARGET_NUMBER:'15550000000',LOOKUP_ID:'1111',WHATSAPP_ACCESS_TOKEN:'mock',WHATSAPP_VERIFY_TOKEN:secret,META_APP_SECRET:secret,WHATSAPP_REGISTRATION_PIN:'000000'},
 outboundService:async req=>{
  assert.equal(req.url,'https://graph.facebook.com/v24.0/'+pid+'/messages');
  const v=await req.json();sent.push(v);
  if(v.to==='15550000004')return Response.json({error:{code:190}},{status:403});
  return Response.json({messages:[{id:'wamid.reply'+sent.length}]});
 }});
try{
 const db=await mf.getD1Database('DB');
 for(const q of readFileSync('schema.sql','utf8').split(';'))if(q.trim())await db.prepare(q).run();
 assert.equal((await mf.dispatchFetch(url,{method:'POST',body:'{}'})).status,401);
 await db.prepare("INSERT INTO control VALUES('matched_phone',?)").bind(JSON.stringify({number:'15550000000',id:pid})).run();
 const now=Math.floor(Date.now()/1000);
 const msg=(t,id=randomUUID(),from=sender,ts=now)=>({type:'text',from,timestamp:String(ts),id:'wamid.'+id,text:{body:t}});
 async function post(messages,options={}){
  const value={messaging_product:'whatsapp',metadata:{phone_number_id:options.pid||pid,display_phone_number:options.number},messages,statuses:options.statuses};
  const body=JSON.stringify({object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value}]}]});
  const token=createHmac('sha256',options.bad?'wrong':secret).update(body).digest('hex');
  return (await mf.dispatchFetch(url,{method:'POST',headers:{'content-type':'application/json','x-hub-signature-256':'sha256='+token},body})).status;
 }
 async function wait(n){
  for(let i=0;i<100;i++){
   if(sent.length>=n && !(await db.prepare('SELECT count(*) n FROM chats WHERE until_at>0').first()).n)break;
   await sleep(40)
  }
  assert.equal(sent.length,n);
 }
 assert.equal(await(await mf.dispatchFetch(url+'?hub.mode=subscribe&hub.challenge=33&hub.verify_token='+secret)).text(),'33');
 assert.equal((await mf.dispatchFetch(url+'?hub.mode=subscribe&hub.challenge=33&hub.verify_token=wrong')).status,403);
 const initial=msg('Hi');
 assert.equal(await post([initial]),200);await sleep(60);assert.equal(sent.length,0);
 await db.prepare("UPDATE control SET value='inbound' WHERE key='mode'").run();
 assert.equal(await post([initial],{bad:true}),401);assert.equal(await post([initial],{pid:'999'}),403);
 assert.equal(await post([msg('Hello',randomUUID(),sender,now-1000)]),200);
 const batch=[initial,msg('beauty salon'),msg('Demo: Bloom Studio')];
 await Promise.all([post(batch),post(batch)]);await wait(3);
 assert.ok(sent.every(x=>x.to===sender));
 assert.match(sent[1].text.body,/beauty-salon/);assert.match(sent[2].text.body,/Bloom\+Studio/);
 assert.equal((await db.prepare('SELECT brand FROM chats').first()).brand,'Bloom Studio');
 await post([],{statuses:[{id:'wamid.reply1',status:'read'},{id:'wamid.reply1',status:'sent'}]});
 assert.equal((await db.prepare('SELECT status FROM receipts').first()).status,'read');
 console.log('Signature, phone, mode, freshness, duplicate, order, demo, receipt passed');
 await post([msg('human'),msg('Please call')]);await wait(4);
 const staffKey='e'.repeat(64),hash=createHash('sha256').update(staffKey).digest('hex');
 const action=(op,body='',requestId=randomUUID())=>mf.dispatchFetch(url+'/inbox/api',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+staffKey},body:JSON.stringify({op,phone:sender,body,requestId})});
 assert.equal((await action('list')).status,401);
 await db.prepare('INSERT INTO staff VALUES(?,?)').bind(hash,now+600).run();
 assert.equal((await(await action('list')).json()).rows[0].state,'human');
 const sid=randomUUID();
 assert.equal((await action('send','Happy to help',sid)).status,200);await wait(5);
 assert.equal((await action('send','Happy to help',sid)).status,409);
 await db.prepare('UPDATE chats SET last_in=0').run();assert.equal((await action('send','test')).status,409);
 assert.equal((await action('bot')).status,200);
 await post([msg('stop'),msg('prices')]);await wait(6);
 assert.equal((await action('human')).status,409);
 await post([msg('start'),msg('prices')]);await wait(8);
 assert.match(sent[7].text.body,/US\$30/);
 await post([msg('Hi',randomUUID(),'15550000004')]);await wait(9);
 assert.equal((await db.prepare("SELECT error FROM turns WHERE status='review'").first()).error,'190');
 const worker=await mf.getWorker();
 await db.prepare("INSERT INTO turns(mid,phone,ts,input,kind) VALUES('recover',?,?,?,?)").bind(sender,now,'prices','text').run();
 await worker.queue('recovery',[{id:'q1',timestamp:new Date(),body:'check',attempts:1}]);
 await wait(10);
 await worker.queue('recovery',[{id:'q2',timestamp:new Date(),body:'cleanup',attempts:1}]);
 await wait(10);
 console.log('Queue recovery and cleanup passed');
 await db.prepare("DELETE FROM control WHERE key='matched_phone'").run();
 await db.prepare("UPDATE control SET value='off' WHERE key='mode'").run();
 assert.equal(await post([msg('private')],{number:'19999999999',pid:'12345678'}),200);
 assert.equal(await post([msg('private')],{number:'15550000000',pid:'12345678',bad:true}),401);
 assert.equal(await db.prepare("SELECT value FROM control WHERE key='candidate'").first(),null);
 await db.prepare("INSERT INTO control VALUES('candidate','12345678')").run();
 assert.equal(await post([msg('private')],{number:'15550000000',pid:'12345678'}),200);
 assert.equal(await db.prepare("SELECT * FROM turns WHERE input='private'").first(),null);
 assert.equal((await action('revoke')).status,200);assert.equal((await action('history')).status,401);
 console.log('Handoff, staff auth, session expiry gate, stop/start, provider failure passed');
}finally{await mf.dispose()}




import {discover} from './meta.mjs';
const original=globalThis.fetch;
try{
 const e={LOOKUP_ID:'111111111',WABA_ID:'222222222',TARGET_NUMBER:'15550000001',SYSTEM_USER_ID:'333333333'};
 let parent=e.WABA_ID;
 globalThis.fetch=async url=>{
  const path=new URL(url).pathname.split('/').pop();
  if(path==='me')return Response.json({id:e.SYSTEM_USER_ID,name:'WebsitesZimbabweAutomation'});
  if(path===e.LOOKUP_ID)return Response.json({id:path,display_phone_number:'+1 555 000 0001',health_status:{entities:[{entity_type:'WABA',id:parent}]}});
  return Response.json({data:[]});
 };
 const report={};
 assert.equal((await discover(e,report)).phone.id,e.LOOKUP_ID);
 assert.equal(report.user.expectedId,true);
 parent='444444444';
 assert.equal(await discover(e,{}),null);
 assert.equal(await discover({...e,TARGET_NUMBER:'19999999999'},{}),null);
 console.log('Direct asset lookup and mismatch rejection passed');
}finally{globalThis.fetch=original}


import {candidateProbe} from './meta.mjs';
try{
 let saved;
 const DB={prepare(q){assert.ok(q.includes("key='candidate_probe'"));return {first:async()=>({key:'candidate_probe'}),bind(s){saved=s;return {run:async()=>{}}}}}};
 globalThis.fetch=async (url,opts)=>{
  assert.equal(opts.method,'GET');
  const other=opts.headers.Authorization==='Bearer initial';
  if(url.includes('app?'))return Response.json({id:other?'1':'2',name:'Application'});
  assert.equal(opts.headers.Authorization,'Bearer secondary');
  if(url.includes('subscribed_apps'))return Response.json({data:[{id:'2'}]});
  return Response.json({data:[]});
 };
 await candidateProbe({DB,LOOKUP_ID:'1234567',WABA_ID:'2345678',WHATSAPP_ACCESS_TOKEN:'initial',WHATSAPP_CANDIDATE_TOKEN:'secondary'});
 assert.equal(JSON.parse(saved).sameApp,false);
 assert.equal(JSON.parse(saved).linked,true);
 assert.doesNotMatch(saved,/initial|secondary/);
 console.log('Separate diagnostic credentials and read-only requests passed');
}finally{globalThis.fetch=original}

