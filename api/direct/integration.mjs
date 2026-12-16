import {Miniflare} from 'miniflare';
import {readFileSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const sender='15550000000', secret='z'.repeat(40), sent=[];
const bindings={DIRECT_SALES:'pilot',WA_PHONE_ID:'123',WA_KEY:secret,WA_TESTERS:sender};
const mf=new Miniflare({workers:[
 {name:'direct',modules:true,scriptPath:'worker.mjs',compatibilityDate:'2026-01-01',
 bindings:{...bindings,META_APP_SECRET:secret,CALLBACK_ORIGIN:'https://pilot.invalid',
 WHATSAPP_ACCESS_TOKEN:'fake',WA_GRAPH_VERSION:'v24.0',SEND_MODE:'tester'},
 durableObjects:{CHATS:{className:'Chat',useSQLite:true}},serviceBindings:{STAGE:'stage'},
 outboundService:async req=>{sent.push(await req.json());return Response.json({messages:[{id:'wamid.fake'}]})}},
 {name:'stage',modules:true,script:readFileSync('../../stage.mjs','utf8'),compatibilityDate:'2026-01-01',bindings,
 d1Databases:['DB'],outboundService:()=>new Response(null,{status:403})}
]});
try{
 const db=await mf.getD1Database('DB','stage');
 await db.exec('CREATE TABLE owners(id TEXT PRIMARY KEY);');
 await db.exec('CREATE TABLE payments(reference TEXT PRIMARY KEY, site_id TEXT, kind TEXT, status TEXT, created INTEGER, created_at INTEGER);');
 for(const file of ['002_whatsapp','003_wa_stage']){
 const sql=readFileSync('../migrations/'+file+'.sql','utf8').replace(/--.*/g,'').replace(/\s+/g,' ');
 for(const q of sql.split(';')) if(/^ *CREATE TABLE/i.test(q)) await db.prepare(q).run();
 }
 const m={id:'wamid.test_enquiry',from:sender,timestamp:String(Math.floor(Date.now()/1000)),type:'text',text:{body:'Hello'}};
 async function deliver(m,n){
 const body=JSON.stringify({object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{
 messaging_product:'whatsapp',metadata:{phone_number_id:'123'},contacts:[{wa_id:sender}],messages:[m]}}]}]});
 for(let i=0;i<2;i++)assert.equal((await mf.dispatchFetch('https://pilot.invalid/webhooks/whatsapp',{method:'POST',body,
 headers:{'content-type':'application/json','x-hub-signature-256':'sha256='+createHmac('sha256',secret).update(body).digest('hex')}})).status,200);
 for(let i=0;i<100&&sent.length<n;i++)await sleep(50);
 }
 await deliver(m,1);
 console.log(sent.map(x=>x.text.body.slice(0,140)));
 assert.equal((await db.prepare('SELECT count(*) n FROM wa_events').first()).n,1);
 assert.equal(sent.length,1);assert.equal(sent[0].to,sender);
 assert.match(sent[0].text.body,/business/);
 await deliver({...m,id:'wamid.test_demo',text:{body:'I own a beauty salon'}},2);
 assert.equal(sent.length,2);
 assert.match(sent[1].text.body,/Salon \/ Spa/);
 assert.ok(sent[1].text.body.includes('https://www.websites.co.zw/'));
 console.log('Repeated greeting and salon request passed');
}finally{await mf.dispose()}
