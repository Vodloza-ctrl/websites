import {Miniflare} from 'miniflare';
import {createHmac} from 'node:crypto';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
const origin='https://pilot.invalid', path=origin+'/webhooks/whatsapp', secret='t'.repeat(40);
const sender='15550000000', sent=[], seen=[];
async function run(mode){
 const mf=new Miniflare({modules:true,scriptPath:'worker.mjs',compatibilityDate:'2026-01-01',
  bindings:{CALLBACK_ORIGIN:origin,WA_PHONE_ID:'123',WA_KEY:'x'.repeat(40),WA_TESTERS:sender,META_APP_SECRET:secret,
    WHATSAPP_VERIFY_TOKEN:secret,WA_GRAPH_VERSION:'v24.0',WHATSAPP_ACCESS_TOKEN:'fake',SEND_MODE:mode},
  durableObjects:{CHATS:{className:'Chat',useSQLite:true}},
  serviceBindings:{STAGE:async req=>{
    assert.equal(req.headers.get('Authorization'),'Bearer '+'x'.repeat(40));
    const {messages:[m]}=await req.json();seen.push(m.id);
    return Response.json({results:[{sender:m.text.body==='wrong'?'15550000001':sender,id:m.id,
      silent:m.text.body==='silent',reply:'Demo '+m.text.body}]});
  }},
  outboundService:async req=>{
    const payload=await req.json();sent.push([req.url,payload.to,payload.text.body]);
    return Response.json({messages:[{id:'wamid.mock1'}]});
  }});
 async function post(messages,sign=true){
   const body=JSON.stringify({object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{
     messaging_product:'whatsapp',metadata:{phone_number_id:'123'},contacts:[{wa_id:sender}],messages}}]}]});
   const mac=createHmac('sha256',sign?secret:'bad').update(body).digest('hex');
   return (await mf.dispatchFetch(path,{method:'POST',body,headers:{'content-type':'application/json','x-hub-signature-256':'sha256='+mac}})).status;
 }
 const msg=t=>({id:'wamid.test_'+t,from:sender,timestamp:String(Math.floor(Date.now()/1000)),type:'text',text:{body:t}});
 try{
   assert.equal(await (await mf.dispatchFetch(path+'?hub.mode=subscribe&hub.challenge=42&hub.verify_token='+secret)).text(),'42');
   assert.equal(await post([msg('bad')],false),401);
   const batch=[msg('first'),msg('silent'),msg('wrong'),msg('last'),{...msg('old'),timestamp:'1000000000'},{...msg('other'),from:'15550000002'}];
   assert.equal(await post(batch),200);assert.equal(await post(batch),200);
   for(let i=0;i<100 && seen.length<4;i++) await sleep(50);
   await sleep(300);
   assert.deepEqual(seen,['first','silent','wrong','last'].map(x=>'wamid.test_'+x));
   assert.deepEqual(sent,mode==='tester'?['first','last'].map(t=>['https://graph.facebook.com/v24.0/123/messages',sender,'Demo '+t]):[]);
   console.log(mode,'passed',seen.length,'backend calls',sent.length,'mock sends');
   seen.length=sent.length=0;
 } finally {await mf.dispose()}
}
await run('off');await run('tester');
