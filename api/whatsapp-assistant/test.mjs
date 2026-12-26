import {needsPerson,guidance} from './sales.mjs';
for(const phrase of ["I paid but my website is offline","My money was deducted and the site is still a draft","I've been debited twice","I want to complain","I have a complaint","I can't log in","My website won't open","My site is down","I sent proof of payment yesterday","I'm unhappy with the service","I need a refund","I paid yesterday and nothing happened","I want to speak to Lenni","The payment went through but I can't see it","Ndakabhadhara asi website yangu haisi kushanda","Ngibhadale kodwa iwebsite yami ayisebenzi"])assert.ok(needsPerson(phrase),phrase);
assert.match(guidance('How do I claim this website?'),/verify your email/);
import {ownerIntent as fashionIntent} from './store.mjs';
assert.equal(fashionIntent("Please hide my campaign film").command,"Set campaign visibility to hidden");
assert.equal(fashionIntent("Change my founder caption to Designer").command,"Set founder caption to Designer");
assert.equal(fashionIntent("Upload my founder photo").command,"FASHION EDITOR");
assert.equal(fashionIntent("Set collection Winter to Warm layers").command,"Set collection Winter to Warm layers");
const merchantCalls=[],followups=[];
import {Miniflare} from 'miniflare';
import {readFileSync} from 'node:fs';
import {createHmac,createHash,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {respond,catalog,redact,saveBrief} from './sales.mjs';
import {origin,path} from './meta.mjs';
import {inbox} from './staff.mjs';
import {hear,voiceRoute} from './gallery.mjs';
{
 const original=globalThis.fetch,bytes=new Uint8Array(40),digest=createHash('sha256').update(bytes).digest('base64');
 let calls=0;
 const AI={run:async(model,data)=>{calls++;assert.match(model,/whisper/);assert.equal(data.audio,Buffer.from(bytes).toString('base64'));return {text:'Marii?'}}};
 try{
  globalThis.fetch=async u=>String(u).startsWith('https://graph.facebook.com/')?Response.json({id:'40',url:'https://lookaside.fbsbx.com/whatsapp_business/audio',mime_type:'audio/ogg; codecs=opus',file_size:40}):new Response(bytes);
  assert.equal((await hear({AI},{media:'40',digest}))[1],'See prices');
  await assert.rejects(hear({AI},{media:'40',digest:'0'.repeat(64)}),/digest/);
  assert.equal(calls,1);
  assert.equal(voiceRoute('my PIN is 1234'),null);
  assert.equal(voiceRoute('confirm payment'),null);
  assert.equal(voiceRoute('intengo')[1],'See prices');
 }finally{globalThis.fetch=original}
 console.log('Voice consent downstream adapter, integrity and limited routing passed');
}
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

// Simulate independent webhook requests with only the state stored in D1.
function thread(initial={}){
 let row={...chat,...initial};
 return async(input,ai=null)=>{
  const c={...row};
  const r=await respond({AI:ai},c,{input:redact(input),kind:'text'},[]);
  row={...c,step:saveBrief(c)};
  delete row.brief;
  return r.output;
 };
}
const client=thread({step:'preview',category:'beauty-salon',brand:'Previous'});
const intro=await client('I have a salon in Bulawayo');
assert.match(intro,/Bulawayo.*name/i);assert.doesNotMatch(intro,/https|Previous/);
assert.match(await client('How much is this?'),/US\$30.*\n.*\n\nWhat public name/);
const named=await client('Kwabanye Salon');
assert.match(named,/name=Kwabanye\+Salon&template=beauty-salon/);
assert.match(named,/Which services/);assert.doesNotMatch(named,/START NOW|Demo:|Bulawayo/);
assert.match(await client('Can clients book appointments?'),/WhatsApp.*optional/);
let calls=0;
const designer={run:async(_,r)=>{
 calls++;
 const prompt=JSON.parse(r.messages.at(-1).content);
 assert.equal(prompt.planning.city,'Bulawayo');
 assert.equal(prompt.planning.offer,'Braids and nails');
 return {response:{intent:'question',category:'beauty-salon',reply:'Pair your braids gallery with close-ups of nail designs.'}};
}};
assert.match(await client('Braids and nails',designer),/close-ups.*\n\n.*WhatsApp/);
assert.equal(calls,1);
assert.match(await client('WhatsApp'),/WhatsApp button.*\n\n.*hours/);
assert.match(await client('Mon to Sat 8am to 6pm'),/Mon to Sat 8am to 6pm.*\n\n.*photos/);
const plan=await client('No');
assert.match(plan,/add your own photos later/);
assert.match(plan,/Kwabanye Salon in Bulawayo.*Braids and nails.*WhatsApp.*8am to 6pm/);
assert.match(plan,/14-day trial/);
const link=await client('Yes please');
assert.match(link,/www\.websites\.co\.zw\/\?intent=trial&template=beauty-salon#start/);
assert.doesNotMatch(link,/name=|city=|Braids/);
assert.match(await client('Show me a restaurant demo'),/template=grill-house/);
assert.doesNotMatch(await client('Garden Kitchen'),/Kwabanye|salon|Bulawayo/);
const concise=thread();
assert.match(await concise('I have a salon called Pretty Hair in Harare'),/name=Pretty\+Hair&template=beauty-salon/);
assert.match(await concise('We do hair and nails, open 8am to 6pm, WhatsApp for bookings and no photos yet'),/Pretty Hair in Harare.*hair and nails.*WhatsApp.*8am to 6pm/);
assert.match(await concise('No thanks'),/come back/);
assert.match(await concise('start over'),/kind|type/);
assert.doesNotMatch(await concise('I have a school'),/Pretty Hair|Harare/);
assert.match(await concise('Does it work without photos?'),/description/);
assert.match(await concise('Bright Futures'),/template=school-institution/);
assert.match(await concise('I already have a Facebook page'),/Keep your social/);
assert.match(await concise('I like it'),/14 days/);
assert.match(await concise('That is too expensive'),/US\$30\/year/);
assert.match(await concise('How do I start?'),/template=school-institution/);
for(const refusal of ['rather not','I would rather not give my name','no name yet','skip','prefer not to say']){
 const anonymous=thread();
 await anonymous('I have a salon in Bulawayo');
 assert.doesNotMatch(await anonymous('My name is Junza'),/Junza|live-preview/);
 assert.match(await anonymous(refusal),/placeholder[\s\S]+name=Bloom\+Studio&template=beauty-salon/);
}
const guarded=thread();
assert.match(await guarded('show me a salon demo'),/Bloom\+Studio/);
assert.doesNotMatch(await guarded('I am not sure'),/name=I/);
assert.doesNotMatch(await guarded('My email is a@example.com'),/example\.com|live-preview/);
assert.doesNotMatch(await guarded('Demo: Secret 12345'),/12345|live-preview/);
assert.match(await guarded('Demo: Bloom Studio'),/name=Bloom\+Studio/);
assert.match(await guarded('START NOW'),/intent=trial/);
assert.match(await guarded('I want to speak to a person'),/paused/);
assert.equal(await guarded('Hi'),'');
await guarded('bot');await guarded('STOP');
assert.equal(await guarded('trial'),'');
assert.doesNotMatch(await guarded('START'),/Bloom/);
assert.match(await ask('I am a real estate agent'),/property business/);
assert.match(await ask('Ndine salon muHarare'),/rinonzi/);
assert.match(await ask('Ngile salon'),/ibizo/);
assert.match(await ask('Is my payment paid?'),/dashboard/);
assert.doesNotMatch(await ask('I need some advice',undefined,{run:async()=>({response:{reply:'I have created your website.'}})}),/created/);
console.log('Natural demos, private state, AI advice, questions, objections, handoff and tailored trial passed');
const privateIntro=name=>"Hi, I viewed the website concept you prepared for "+name+" and I'd like to discuss making it official.";
const interest=thread({category:'beauty-salon',brand:'Earlier',step:'details'});
assert.match(await interest(privateIntro('Bloom & Beauty')),/private website demo for Bloom & Beauty/);
assert.match(await interest('Prices'),/US\$30/);
assert.match(await interest('What about .com?'),/US\$30.*co\.zw.*\.com.*US\$20.*US\$50/);
const go=await interest('Go live');
assert.match(go,/intent=trial/);assert.doesNotMatch(go,/wa\.me|paused/);
assert.match(await interest('I want .com'),/intent=trial/);
assert.match(await ask('Go live'),/intent=trial/);
assert.match(await ask('How much is .com?'),/US\$50/);
assert.doesNotMatch(await ask('Website prices?'),/US\$50|US\$20/);
assert.match(await ask('I want .com'),/US\$20.*US\$50/);
const taking=await interest('Can you change my logo?');
assert.match(taking,/paused/);
const direct=new URL(taking.split('\n').at(-1));
assert.equal(direct.origin+direct.pathname,'https://wa.me/263716173131');
assert.match(direct.searchParams.get('text'),/design changes for Bloom & Beauty.*WZ-[A-F0-9]{8}/);
assert.equal(await interest('A second question'),'');
assert.equal(await interest('LENNI'),taking);
await interest('BOT');
assert.match(await interest('prices'),/US\$30/);
const guardedIssue=thread();
const paymentHelp=await guardedIssue('I paid but it is missing. PIN 882933 https://example.org');
assert.match(paymentHelp,/payment%20support/);
assert.doesNotMatch(paymentHelp,/882933|example|missing/);
assert.match(await ask('I cannot log in'),/account%20access/);
assert.match(await ask('My site is down'),/website%20issue/);
assert.match(await ask('Can I speak to the owner?'),/wa\.me\/263716173131/);
const noDraft=thread();
await noDraft(privateIntro('Private @ Inbox'));
assert.doesNotMatch(await noDraft('Go live'),/Inbox|%40/);
await noDraft('STOP');assert.equal(await noDraft('LENNI'),'');
assert.equal(await noDraft(privateIntro('New Name')),'');
console.log('Private demo context, editable direct handoff, unsupported names and opt-out passed');
const html=await inbox().text();
new Function(html.match(/<script [^>]+>([\s\S]*)<\/script>/)[1]);
console.log('Templates, languages, dashboard links, AI guard and inbox script passed');
const secret='s'.repeat(40), sender='15550000001',pid='1234',url=origin+path,sent=[];
assert.match(await ask('Can I upload pictures here?'),/USE PHOTOS/);
const example=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNXsAAAAASUVORK5CYII=','base64');
const photoBytes=id=>Buffer.concat([example,Buffer.from(String(id))]);
const photoDigest=id=>createHash('sha256').update(photoBytes(id)).digest('base64');
let lookups=0;
const mf=new Miniflare({modules:true,scriptPath:'worker.mjs',compatibilityDate:'2025-09-01',d1Databases:['DB'],queueProducers:{RECOVERY:'recovery'},r2Buckets:['PHOTOS'],
 bindings:{TARGET_NUMBER:'15550000000',LOOKUP_ID:pid,WABA_ID:'account',META_TARGET_APP:'new',WHATSAPP_CANDIDATE_TOKEN:'target',META_CANDIDATE_APP_SECRET:secret,WHATSAPP_ACCESS_TOKEN:'mock',WHATSAPP_VERIFY_TOKEN:secret,META_APP_SECRET:'old',WHATSAPP_REGISTRATION_PIN:'000000'},
 serviceBindings:{MERCHANT:async req=>{
  const form=req.headers.get('content-type')?.startsWith('multipart/')?await req.formData():null;
  const data=form?JSON.parse(form.get('data')):await req.json();
  merchantCalls.push(data);
  if(data.action==='sales-stages')return Response.json({['a'.repeat(32)]:'checkout incomplete',['b'.repeat(32)]:'verified purchase'});
  if(data.action==='shop-orders')return Response.json({link:'test',title:'Shop',rows:[{id:'order123456',status:'paid',total_usd:19}],next:'delivered',total:19});
  if(data.action==='checkout'&&data.phone==='263777000008'){
   const demos=['a','b'].map(x=>({ref:x.repeat(16)+'-'+x.repeat(32),title:'Prepared '+x}));
   if(data.op==='recognize')return Response.json({demos});
   if(data.op==='view-prepared'&&data.ref===demos[1].ref)return Response.json({url:'https://second.sale.co.zw/?preview_token=fixture'});
  }
  if(data.action==='checkout'&&data.op==='recognize')return Response.json({owner:data.phone==='263771234567',demos:[]});
  if(data.action==='checkout'&&data.op==='prompt-demo')return Response.json(data.confirm?{status:'requested',reference:'test'}:{brand:'Demo Shop'});
  if(data.action==='checkout')return Response.json(({request:{ok:true},verify:{site:'test1',stamp:'stamp'},quote:{title:'Bloom Studio',domain:'bloomstudio.com',annual:50,amount:45,nonce:'x'},pay:{prompt:true,amount:45},status:{status:'pending'},receipt:{pdf:'%PDF-1.4 test'}})[data.op]);
  if(data.action==='domain-search')return Response.json({likely_taken:data.query==='taken',rates:{annual:30,upgrade:50,discount:5},promo:1,closes:Math.floor(Date.now()/1000)+(data.phone==='263777000009'?-1:86400),checked:true,suggestions:[{domain:data.query+'.com',available:true}]});
  if(data.action==='editing')return Response.json(data.phone==='263771234567'?{link:'shop-id',school:1,images:1,products:1,copy:1,title:'Test Merchant'}:{});
  if(data.action==='products'&&data.command==='PRICE Red dress | 22')return Response.json({text:'Price preview',code:'123456789a'});
  if(data.action==='copy'&&(data.command.includes('friendlier')||data.command.startsWith('Set notice to Friday')))return Response.json({text:'Copy preview',code:'987654321a'});
  if(data.action==='images'){
   if(form){
    assert.equal(form.get('photo').type,'image/png');
    return Response.json({text:'Logo saved'});
   }
   if(data.command.toUpperCase()==='SAVE IMAGE ABCD123456')return Response.json({media:{media:'3',digest:photoDigest(3)}});
   if(data.media)return Response.json({text:'Review your logo',image:{id:data.media.media},code:'abcd123456'});
   return Response.json({text:'Image help'});
  }
  if(data.action==='copy')return Response.json({text:'Copy preview'});
  if(data.action==='products'){
   if(form){
    assert.equal(form.get('photo').type,'image/png');
    return Response.json({text:'Product photo saved'});
   }
   if(data.command==='CONFIRM abc1234567')return Response.json({media:{media:'3',digest:photoDigest(3)}});
   return Response.json({text:'Product preview'});
  }
  return Response.json(data.action==='status'?{status:'linked',site:{site_name:'Test Merchant',status:'published',plan:'starter'}}:{status:data.action==='prove'?'confirm':'off'});
 },RENDERER:async req=>{
   const u=new URL(req.url);assert.equal(u.hostname,'preview.internal');assert.equal(u.pathname,'/personalize');assert.equal(req.method,'POST');
   assert.equal(req.headers.has('cookie'),false);assert.equal(req.headers.has('Authorization'),false);
   const data=await req.json();assert.ok(data.brief.brand);assert.ok(data.template);
   if(data.brief.brand==='Tameka Butchery'){
    assert.equal(data.brief.city,'Gwanda');assert.equal(data.brief.products.length,4);
    assert.equal(data.brief.services[0].name,'braai shisanyama catering services');
    assert.equal(data.brief.onlineSelling,true);
   }
   return new Response('<!doctype html><html><head><title>Preview</title></head><body><section class="hero"><h1>'+data.brief.brand+'</h1><p>'+[data.brief.city,...data.brief.products.map(i=>i.name),...data.brief.services.map(i=>i.name)].join(' · ')+'</p><img class="hero-bg" src="'+(data.images.hero||'https://assets.websites.co.zw/example-illustration.jpg')+'"></section><script>alert(1)</script></body></html>',{headers:{'content-type':'text/html'}});
  }},
 outboundService:async req=>{
  const u=new URL(req.url);
  if(req.method==='GET'){
   assert.equal(req.headers.get('Authorization'),'Bearer target');
   const id=u.pathname.split('/').at(-1);
   if(u.pathname.endsWith('/message_templates'))return Response.json({data:[0,1,2,3].map(i=>({
     id:String(i+1),name:'offer_'+i,language:'en_US',status:i===3?'PENDING':'APPROVED',category:'MARKETING',parameter_format:i===1?'NAMED':'POSITIONAL',
     components:[...(i===1?[{type:'HEADER',format:'IMAGE'}]:[]),{type:'BODY',text:i===1?'Hi {{name}}':'Hi {{1}}'},{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'View my demo'}]}]
    }))});
   if(u.hostname==='graph.facebook.com'){
    lookups++;
    assert.equal(u.searchParams.get('phone_number_id'),pid);
    return Response.json({id,file_size:id==='9'?6000000:photoBytes(id).length,sha256:photoDigest(id),mime_type:'image/png',url:'https://'+(id==='8'?'invalid.example':'lookaside.fbsbx.com')+'/whatsapp_business/attachments/'+id});
   }
   assert.equal(u.hostname,'lookaside.fbsbx.com');
   return new Response(photoBytes(id==='7'?'6':id),{headers:{'content-type':'image/png'}});
  }
  if(u.pathname.endsWith('/media'))return Response.json({id:'123'});
  assert.equal(req.url,'https://graph.facebook.com/v24.0/'+pid+'/messages');
  assert.equal(req.headers.get('Authorization'),'Bearer target');const v=await req.json();
  if(v.status==='read')return Response.json({success:true});
  if(v.interactive?.body?.text.startsWith('Does this design work for')){followups.push(v);return Response.json({messages:[{id:'wamid.follow'+followups.length}]})}
  sent.push(v);
  if(v.to==='15550000009'&&v.type==='interactive')return Response.json({error:{code:131009}},{status:400});
  if(v.to==='15550000004')return Response.json({error:{code:190}},{status:403});
  return Response.json({messages:[{id:'wamid.reply'+sent.length}]});
 }});
try{
 const db=await mf.getD1Database('DB');
 for(const q of readFileSync('schema.sql','utf8').split(';'))if(q.trim())await db.prepare(q).run();
 assert.equal((await mf.dispatchFetch(url,{method:'POST',body:'{}'})).status,401);
 await db.prepare("INSERT INTO control VALUES('matched_phone',?)").bind(JSON.stringify({number:'15550000000',id:pid,app:'new',account:'account',since:Math.floor(Date.now()/1000)-5})).run();
 const now=Math.floor(Date.now()/1000);
 const msg=(t,id=randomUUID(),from=sender,ts=now)=>({type:'text',from,timestamp:String(ts),id:'wamid.'+id,text:{body:t}});
 async function post(messages,options={}){
  const value={messaging_product:'whatsapp',metadata:{phone_number_id:options.pid||pid,display_phone_number:options.number},messages,statuses:options.statuses};
  const body=JSON.stringify({object:'whatsapp_business_account',entry:[{id:options.account||'account',changes:[{field:'messages',value}]}]});
  const token=createHmac('sha256',options.bad?'old':secret).update(body).digest('hex');
  return (await mf.dispatchFetch(options.legacy?url:url+'/websites',{method:'POST',headers:{'content-type':'application/json','x-hub-signature-256':'sha256='+token},body})).status;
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
 assert.equal(await post([initial],{account:'other'}),403);
 assert.equal(await post([initial],{legacy:true,bad:true}),200);
 assert.equal(await post([msg('Hi','tooearly',sender,now-40)]),200);
 assert.equal(await db.prepare('SELECT count(*) FROM turns').first('count(*)'),0);
 const batch=[initial,msg('I have a salon in Bulawayo'),msg('Bloom Studio')];
 await Promise.all([post(batch),post(batch)]);await wait(3);
 assert.ok(sent.every(x=>x.to===sender));
 assert.match(sent[1].text.body,/Bulawayo.*name/);assert.match(sent[2].interactive.body.text,/Bloom Studio/);
 assert.equal(sent[2].interactive.type,'cta_url');
 const firstCard=sent[2].interactive.action.parameters.url;
 assert.ok(firstCard.startsWith(url+'/demo/'));
 assert.equal(sent[2].interactive.header.image.link,firstCard+'/cover.jpg');
 const cardPage=await(await mf.dispatchFetch(firstCard)).text();
 assert.match(cardPage,/og:title" content="Bloom Studio/);
 assert.ok(cardPage.includes('Cormorant Garamond')&&cardPage.includes('Jost')&&!cardPage.includes('<iframe'));
 const bucket=await mf.getR2Bucket('PHOTOS');
 const {deflateSync}=await import('node:zlib');
 await bucket.put('cards-v1-beauty-salon',JSON.stringify({palette:'////',pixels:deflateSync(Buffer.alloc(721*300)).toString('base64')}));
 const graphic=await mf.dispatchFetch(firstCard+'/card.png');
 assert.equal(graphic.status,200);assert.equal(graphic.headers.get('content-type'),'image/png');
 assert.equal(Buffer.from(await graphic.arrayBuffer()).toString('hex',0,8),'89504e470d0a1a0a');
 assert.equal((await db.prepare('SELECT brand FROM chats').first()).brand,'Bloom Studio');
 assert.equal(JSON.parse(await db.prepare('SELECT step FROM chats').first('step')).brief.city,'Bulawayo');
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
 assert.match(sent[7].interactive.body.text,/US\$30/);
 await post([msg('Hi',randomUUID(),'15550000004')]);await wait(9);
 assert.equal((await db.prepare("SELECT error FROM turns WHERE status='review'").first()).error,'190');
 const worker=await mf.getWorker();
 await db.prepare("INSERT INTO turns(mid,phone,ts,input,kind) VALUES('recover',?,?,?,?)").bind(sender,now,'prices','text').run();
 await worker.queue('recovery',[{id:'q1',timestamp:new Date(),body:'check',attempts:1}]);
 await wait(10);
 await worker.queue('recovery',[{id:'q2',timestamp:new Date(),body:'cleanup',attempts:1}]);
 await wait(10);
 console.log('Queue recovery and cleanup passed');

 const picSender='15550000006',another='15550000007';
 const pictured=(id,from=picSender)=>({...msg('',randomUUID(),from),type:'image',image:{id:String(id),mime_type:'image/png',sha256:photoDigest(id)}});
 const album=[1,2,3,4].map(i=>pictured(i));
 await post([msg('I have a salon called Bloom Studio',randomUUID(),picSender)]);await wait(11);
 await post(album);await wait(12);await post(album);await wait(12);
 assert.match(sent[11].interactive.action.buttons[0].reply.title,/Use these photos/);
 assert.equal(lookups,0);
 assert.equal((await db.prepare("SELECT count(*) n FROM wa_media WHERE state='pending'").first()).n,4);
 await post([msg('use photos',randomUUID(),another)]);await wait(13);
 assert.equal(lookups,0);assert.match(sent[12].text.body,/first/);
 const include=msg('USE PHOTOS',randomUUID(),picSender);
 await post([include]);await wait(14);
 assert.equal(lookups,4);
 assert.match(sent[13].interactive.body.text,/4 images/);
 const shared=sent[13].interactive.action.parameters.url;
 const site=await mf.dispatchFetch(shared+'/site');
 assert.equal(site.status,200);
 const copy=await site.text();
 assert.equal((copy.match(/data:image\/png;base64,/g)||[]).length,4);
 assert.ok(copy.includes(shared+'/3')&&!copy.includes('<script')&&!copy.includes('<iframe'));
 const signup=await mf.dispatchFetch(shared+'/start',{redirect:'manual'});
 assert.equal(new URL(signup.headers.get('Location')).searchParams.get('text'),'GO LIVE '+shared.split('/').at(-1));
 assert.ok(copy.includes('Bloom Studio'));
 const first=await mf.dispatchFetch(shared+'/0');
 assert.equal(first.status,200);assert.equal(first.headers.get('content-type'),'image/png');
 assert.match(first.headers.get('cache-control'),/no-store/);
 assert.equal((await mf.dispatchFetch(shared+'/4')).status,404);
 assert.equal((await mf.dispatchFetch(shared.replace(/.$/,v=>v==='a'?'b':'a')+'/0')).status,404);
 assert.equal((await mf.dispatchFetch(shared)).headers.get('referrer-policy'),'no-referrer');
 await post([include]);await wait(14);
 await post([msg('DELETE PHOTOS',randomUUID(),another)]);await wait(15);
 assert.equal((await mf.dispatchFetch(shared+'/0')).status,200);
 await post([msg('DELETE PHOTOS',randomUUID(),picSender)]);await wait(16);
 assert.equal((await mf.dispatchFetch(shared+'/0')).status,404);
 assert.equal((await mf.dispatchFetch(shared)).status,404);
 assert.equal((await bucket.list({prefix:'photos/'})).objects.length,0);
 await db.prepare("UPDATE wa_demos SET expires=unixepoch()-1").run();
 assert.equal((await mf.dispatchFetch(firstCard)).status,404);
 assert.equal((await mf.dispatchFetch(firstCard+'/card.png')).status,404);
 const broken='15550000008';
 await post([msg('I own a salon called Lotus Hair',randomUUID(),broken)]);await wait(17);
 await post([pictured(7,broken),pictured(8,broken),pictured(9,broken)]);await wait(18);
 await post([msg('use photos',randomUUID(),broken)]);await wait(19);
 assert.match(sent.at(-1).text.body,/No photos were shared/);
 assert.equal((await bucket.list({prefix:'photos/'})).objects.length,0);
 await post([msg('stop',randomUUID(),broken)]);await wait(20);
 await post([pictured(1,broken)]);await sleep(200);assert.equal(sent.length,20);
 const fallback='15550000009';
 await post([msg('I own a salon called Sunshine Hair',randomUUID(),fallback)]);await wait(22);
 assert.equal(sent.at(-1).text.preview_url,true);assert.match(sent.at(-1).text.body,/Sunshine Hair/);
 assert.ok(sent.at(-1).text.body.startsWith(sent.at(-2).interactive.action.parameters.url));
 console.log('Named cards, media consent, photo integrity, album deduplication, isolation, revocation, expiry and fallback passed');
 const logoSender='15550000011';
 const branded=[1,2,3].map(i=>pictured(i,logoSender));
 branded[0].image.caption='LOGO';branded[2].image.caption='COVER';
 await post([msg('I own a salon called Rose Studio',randomUUID(),logoSender)]);await wait(23);
 await post([msg('BRAND #112233',randomUUID(),logoSender)]);await wait(24);
 await post(branded);await wait(25);
 await post([msg('USE PHOTOS',randomUUID(),logoSender)]);await wait(26);
 const styled=sent.at(-1).interactive.action.parameters.url;
 const brandPage=await(await mf.dispatchFetch(styled)).text();
 assert.ok(brandPage.includes('class="logo-img"')&&brandPage.includes('--gold:#112233;')&&brandPage.includes('Rose Studio'));
 const style=await db.prepare('SELECT logo,cover,accent FROM wa_demo_options WHERE id=?').bind(styled.split('/').at(-1)).first();
 assert.deepEqual(style,{logo:0,cover:2,accent:'#112233'});
 assert.equal((brandPage.match(/data:image\/png;base64,/g)||[]).length,3);
 assert.equal(sent.at(-1).interactive.header.image.link,styled+'/cover.jpg');
 assert.match(sent.at(-1).interactive.body.text,/with your logo/);
 await post([msg('DELETE PHOTOS',randomUUID(),logoSender)]);await wait(27);
 assert.equal((await mf.dispatchFetch(styled+'/cover.jpg')).status,404);
 console.log('Logo and cover captions, brand colours, font embedding and mobile signup passed');
 const late='15550000012';
 await post([msg('I own a salon called Gold Studio',randomUUID(),late)]);await wait(28);
 await post([pictured(1,late),pictured(2,late)]);await wait(29);
 await post([msg('USE PHOTOS',randomUUID(),late)]);await wait(30);
 const firstGallery=sent.at(-1).interactive.action.parameters.url;
 const logo=pictured(3,late);logo.image.caption='Logo';
 await post([logo]);await wait(31);
 await post([msg('USE PHOTOS',randomUUID(),late)]);await wait(32);
 const updated=sent.at(-1).interactive.action.parameters.url;
 assert.notEqual(firstGallery,updated);
 const detailsOf=async url=>db.prepare("SELECT n,expires FROM wa_demos WHERE id=?").bind(url.split('/').at(-1)).first();
 const original=await detailsOf(firstGallery),revised=await detailsOf(updated);
 assert.equal(original.n,2);assert.equal(revised.n,3);
 assert.equal(revised.expires,original.expires);
 assert.doesNotMatch(await(await mf.dispatchFetch(firstGallery)).text(),/class="logo-img"/);
 assert.match(await(await mf.dispatchFetch(updated)).text(),/class="logo-img"/);
 await post([msg('DELETE PHOTOS',randomUUID(),late)]);await wait(33);
 for(const u of [firstGallery,updated])assert.equal((await mf.dispatchFetch(u)).status,404);
 console.log('Late logo keeps gallery, preserves original expiry and revokes both links passed');
 const switching='15550000013';
 const request=async(input,count)=>{await post([msg(input,randomUUID(),switching)]);await wait(count)};
 await request('I own a salon called May Studio',34);
 await post([pictured(1,switching),pictured(2,switching)]);await wait(35);
 await request('USE PHOTOS',36);
 const originalDemo=sent.at(-1).interactive.action.parameters.url;
 const originalExpiry=(await detailsOf(originalDemo)).expires;
 await post([pictured(3,switching)]);await wait(37);
 await request('Show me a school demo',38);
 const schoolDemo=sent.at(-1).interactive.action.parameters.url;
 assert.notEqual(schoolDemo,originalDemo);
 assert.equal((await detailsOf(schoolDemo)).n,0);
 assert.equal((await detailsOf(originalDemo)).expires,originalExpiry);
 assert.equal((await mf.dispatchFetch(originalDemo+'/0')).status,200);
 assert.equal((await mf.dispatchFetch(schoolDemo+'/0')).status,404);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM wa_media WHERE phone=?').bind(switching).first()).n,0);
 await request('STOP',39);
 assert.equal((await mf.dispatchFetch(originalDemo)).status,404);
 console.log('Project switching keeps active links separate, clears pending images and respects STOP');
 const num='15550000016';
 const concept=msg(privateIntro('Luna & Co'),randomUUID(),num);
 await post([concept,concept]);await wait(40);
 assert.equal(sent.at(-1).to,num);
 assert.deepEqual(sent.at(-1).interactive.action.buttons.map(b=>b.reply.title),['Prices','Go live','Talk to Lenni']);
 const tap=title=>({...msg('',randomUUID(),num),type:'interactive',interactive:{button_reply:{title}}});
 await post([tap('Prices')]);await wait(41);
 assert.match(sent.at(-1).interactive.body.text,/US\$30/);
 const click=tap('Talk to Lenni');
 await post([click,click,msg('Please call me',randomUUID(),num)]);await wait(42);
 const contact=sent.at(-1).interactive;
 assert.equal(sent.at(-1).to,num);
 assert.equal(contact.type,'cta_url');
 assert.equal(contact.action.parameters.display_text,'Message Lenni');
 const directDraft=new URL(contact.action.parameters.url);
 assert.equal(directDraft.pathname,'/263716173131');
 const open=async()=>(await(await action('list')).json()).rows.find(r=>r.phone===num);
 const record=await open();
 assert.equal(record.state,'human');assert.equal(record.topic,'Private demo');assert.equal(record.brand,'Luna & Co');
 assert.equal(record.concept,true);assert.ok(!record.answered);assert.equal(record.step,undefined);
 assert.ok(directDraft.searchParams.get('text').includes(record.ref));
 assert.ok(directDraft.searchParams.get('text').includes('Luna & Co'));
 const replyToClient=(op,body='')=>mf.dispatchFetch(url+'/inbox/api',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+staffKey},body:JSON.stringify({op,phone:num,body,requestId:randomUUID()})});
 assert.equal((await replyToClient('send','This is Lenni. How can I help?')).status,200);await wait(43);
 assert.equal(sent.at(-1).to,num);
 assert.equal((await open()).answered,1);
 await post([msg('Thanks',randomUUID(),num)]);await wait(43);
 assert.equal((await open()).answered,0);
 assert.equal((await replyToClient('bot')).status,200);
 assert.equal((await open()).state,'bot');
 assert.doesNotMatch(await db.prepare('SELECT step FROM chats WHERE phone=?').bind(num).first('step'),/WZ-|concept/);
 await post([msg('prices',randomUUID(),num)]);await wait(44);assert.match(sent.at(-1).interactive.body.text,/US\$30/);
 await post([msg('Talk to Lenni about my logo',randomUUID(),'15550000009')]);await wait(46);
 assert.equal(sent.at(-1).type,'text');assert.match(sent.at(-1).text.body,/https:\/\/wa.me\/263716173131/);
 assert.ok(!sent.some(r=>r.to==='263716173131'));
 console.log('Private claim, quick replies, staff reference, reply, closure, fallback and no automatic forwarding passed');
 await post([msg(privateIntro('Test Studio'),randomUUID(),num)]);await wait(47);
 await post([tap('Prices')]);await wait(48);
 assert.match(sent.at(-1).interactive.body.text,/US\$30/);
 assert.match(sent.at(-1).interactive.body.text,/US\$45.*[\s\S]*US\$50/);
 await post([tap('Go live')]);await wait(49);
 const take=()=>new URL(sent.at(-1).interactive.action.parameters.url).hash.slice(1);
 const transfer=(secret,index)=>mf.dispatchFetch('https://transfer.internal/draft',{method:'POST',body:JSON.stringify({secret,index})});
 assert.equal((await(await transfer(take())).json()).concept,true);
 const fresh='15550000055';
 const step=async(text,n,from=fresh)=>{await post([msg(text,randomUUID(),from)]);await wait(n)};
 await step('I own a salon called Fresh Studio',50);
 await post([pictured(1,fresh),pictured(2,fresh)]);await wait(51);
 await step('USE PHOTOS',52);
 const demoId=sent.at(-1).interactive.action.parameters.url.split('/').at(-1);
 assert.equal((await transfer(demoId)).status,404);
 await step('GO LIVE '+demoId,53,another);
 assert.match(sent.at(-1).text.body,/unavailable/);
 await step('Free trial',54);
 const secretKey=take();
 const imported=await(await transfer(secretKey)).json();
 assert.equal(imported.brand,'Fresh Studio');assert.equal(imported.n,2);
 assert.equal((await transfer(secretKey,0)).status,200);
 assert.equal((await transfer(secretKey,2)).status,404);
 assert.equal(await db.prepare("SELECT 1 FROM turns WHERE output LIKE ?").bind('%'+secretKey+'%').first(),null);
 await step('Services: Braids $20, Nails $10',55);
 const revision=sent.at(-1).interactive.action.parameters.url.split('/').at(-1);
 assert.notEqual(revision,demoId);
 assert.equal((await(await transfer(secretKey)).json()).items.length,0);
 await step('Free trial',56);assert.equal((await(await transfer(take())).json()).id,revision);
 assert.equal((await(await transfer(take())).json()).items[0].price,'20');
 await step('DELETE PHOTOS',57);assert.equal((await transfer(secretKey)).status,404);
 console.log('Transfers require original sender, isolate media, exclude secrets from transcripts and respect revocation');
 assert.equal((await open()).state,'bot');
 const account='d'.repeat(64),subscriber='15550000998';
 const billing=async(action,extra={})=>(await mf.dispatchFetch('https://transfer.internal/billing',{method:'POST',body:JSON.stringify({account,action,...extra})})).json();
 const count=sent.length;
 assert.equal((await billing('status')).status,'off');
 const {token}=await billing('link');
 assert.match(token,/^[a-f0-9]{32}$/);
 await post([msg('WEBSITE UPDATES '+token,randomUUID(),subscriber)]);await wait(count+1);
 assert.equal((await billing('status')).ending,'0998');
 assert.equal(await db.prepare("SELECT 1 FROM turns WHERE input LIKE ?").bind('%'+token+'%').first(),null);
 const notice={title:'Example',detail:'Payment received',created:now+300};
 assert.equal((await billing('send',{...notice,created:now-900})).status,'off');
 assert.equal((await billing('send',notice)).status,'accepted');
 assert.equal(sent.at(-1).to,subscriber);
 await db.prepare("UPDATE chats SET last_in=unixepoch()-90000 WHERE phone=?").bind(subscriber).run();
 assert.equal((await billing('send',notice)).status,'template_wait');
 await post([msg('STOP',randomUUID(),subscriber)]);await sleep(350);
 assert.equal((await billing('status')).status,'off');
 console.log('Verified WhatsApp account links, consent cutoff, 24-hour gate and STOP passed');
 {
  const phone='263770000001';
  const staffCall=(op,body={},requestId=randomUUID())=>mf.dispatchFetch(url+'/inbox/api',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+staffKey},body:JSON.stringify({op,phone,body,requestId})});
  const inbound=async(text,payload)=>{
   const n=sent.length;
   await post([payload?{...msg('',randomUUID(),phone),type:'button',button:{payload,text}}:msg(text,randomUUID(),phone)]);
   await wait(n+1);
  };
  await db.prepare("INSERT INTO control VALUES('manual_budget',?)").bind(JSON.stringify({limit:50,zw:25})).run();
  await db.prepare("INSERT INTO chats(phone,last_in,brand,category) VALUES(?,unixepoch()-95000,'Test','beauty-salon')").bind(phone).run();
  const catalog=await (await staffCall('catalog')).json();
  assert.equal(catalog.list.length,3);
  const tpl={template:catalog.list[0],values:['Jane'],cost:25};
  assert.equal((await staffCall('manual',tpl)).status,409);
  await inbound('YES WEBSITE OFFERS');
  await db.prepare('UPDATE chats SET last_in=unixepoch()-95000 WHERE phone=?').bind(phone).run();
  assert.equal((await staffCall('send','free text')).status,409);
  assert.equal((await staffCall('manual',{...tpl,template:{...tpl.template,name:'other'}})).status,409);
  const simulateStage=id=>db.prepare("INSERT OR REPLACE INTO control VALUES(?,?)").bind('sales:'+phone,JSON.stringify({demo:id.repeat(32),stage:'checkout link',until:Math.floor(Date.now()/1000)+3600})).run();
  await simulateStage('a');
  const report=await (await staffCall('list')).json();
  assert.ok(report.metrics.attempts>0);
  assert.ok(report.metrics.inbound>0&&report.metrics.previews>0);
  assert.equal(report.metrics.buyers,undefined);
  assert.equal(report.rows.find(r=>r.phone===phone).follow,true);
  await simulateStage('b');
  assert.equal((await staffCall('manual',{...tpl,follow:true})).status,409);
  await simulateStage('a');
  const request=randomUUID();
  const batch=await Promise.all([staffCall('manual',{...tpl,follow:true},request),staffCall('manual',{...tpl,follow:true})]);
  assert.deepEqual(batch.map(r=>r.status).sort(),[200,409]);
  assert.equal(sent.at(-1).template.components[0].parameters[0].text,'Jane');
  const payload=sent.at(-1).template.components[1].parameters[0].payload;
  const graphId='wamid.reply'+sent.length;
  for(const status of ['sent','delivered','read','sent'])await post([],{statuses:[{status,id:graphId}]});
  assert.equal((await (await staffCall('history')).json()).at(-1).delivery,'read');
  await inbound('View my demo',payload);
  assert.ok(JSON.stringify(sent.at(-1)).includes('preview.websites.co.zw'));
  const img={...tpl,template:catalog.list[1],image:'data:image/png;base64,'+Buffer.from(photoBytes('1')).toString('base64')};
  assert.equal((await staffCall('manual',img)).status,200);
  assert.equal(sent.at(-1).template.components[0].parameters[0].image.id,'123');
  assert.equal(sent.at(-1).template.components[1].parameters[0].parameter_name,'name');
  assert.equal((await staffCall('manual',{...tpl,template:catalog.list[2]})).status,409);
  await inbound('Talk to Lenni','wcz:lenni:'+request);
  assert.equal((await db.prepare('SELECT state FROM chats WHERE phone=?').bind(phone).first()).state,'human');
  await inbound('Opt out','wcz:stop:'+request);
  assert.equal((await staffCall('catalog')).status,409);
  await inbound('START');
  assert.equal((await (await staffCall('catalog')).json()).MARKETING,false);
  console.log('Manual templates, consent, expired window, race, image, variables, buttons, delivery, cap and opt-out passed');
 }
 {
  const phone='263771234567',code='ab'.repeat(24);
  async function send(t){
   const n=sent.length;
   await post([msg(t,randomUUID(),phone)]);
   await wait(n+1);
   return sent.at(-1).text.body;
  }
  assert.match(await send('LINK MY WEBSITE '+code),/Phone verified/);
  assert.match(merchantCalls.at(-1).proof,/^[a-f0-9]{64}$/);
  assert.match(await send('my site'),/Test Merchant/);
  for(const t of ['MY SCHOOL','Set notice to Closed Friday','Set fees to Contact us','MY TEXT','Edit my About to sound warmer','Set headline to Open today','SAVE TEXT 4abc55de11','CANCEL TEXT']){
   assert.match(await send(t),/Copy preview/);
   assert.equal(merchantCalls.at(-1).command,t);
  }
  assert.match(await send('MY PRODUCTS'),/Product preview/);
  for(const t of ['STOCK #abcd12 | 2','PRICE #abcd12 | 15','SOLD #abcd12','REMOVE PRODUCT #abcd12','CANCEL PRODUCT']){
   assert.match(await send(t),/Product preview/);
   assert.equal(merchantCalls.at(-1).command,t);
  }
  const upload=pictured(3,phone);
  upload.image.caption='ADD PRODUCT Red dress | 25 | 2';
  const total=sent.length;
  await post([upload]);await wait(total+1);
  assert.equal(merchantCalls.at(-1).media.media,'3');
  assert.equal(await db.prepare('SELECT * FROM wa_media WHERE mid=?').bind(upload.id).first(),null);
  assert.match(await send('CONFIRM abc1234567'),/Product photo saved/);
  console.log('Product captions, private photo transfer and command routing passed');
  assert.equal(await send('MY IMAGES'),'Image help');
  const websiteLogo=pictured(3,phone);
  websiteLogo.image.caption='Site Logo';
  const beforeLogo=sent.length;
  await post([websiteLogo]);await wait(beforeLogo+1);
  assert.equal(await db.prepare('SELECT * FROM wa_media WHERE mid=?').bind(websiteLogo.id).first(),null);
  const previewLogo=sent.at(-1).interactive;
  assert.equal(previewLogo.header.image.id,'3');
  assert.equal(previewLogo.action.buttons[1].reply.id,'wzi:cancel:abcd123456');
  const confirmLogo={...msg('',randomUUID(),phone),type:'interactive',interactive:{button_reply:previewLogo.action.buttons[0].reply}};
  await post([confirmLogo]);await wait(beforeLogo+2);
  assert.equal(sent.at(-1).text.body,'Logo saved');
  assert.equal(merchantCalls.at(-1).action,'images');
  console.log('Image caption isolation, interactive preview and approval passed');
  const next=async message=>{
   const count=sent.length;
   await post([message]);await wait(count+1);
   return sent.at(-1);
  };
  const chat=t=>next(msg(t,randomUUID(),phone));
  const tap=b=>next({...msg('',randomUUID(),phone),type:'interactive',interactive:{button_reply:b.reply}});
  await db.prepare('UPDATE turns SET ts=ts-120 WHERE phone=?').bind(phone).run();
  assert.match((await chat('Hie!')).interactive.body.text,/Welcome back/);
  assert.match((await chat('Could you post a notice for parents?')).text.body,/What should the notice say/);
  const note=(await chat('Friday is consultation day.')).interactive;
  assert.equal(merchantCalls.at(-1).command,'Set notice to Friday is consultation day.');
  await tap(note.action.buttons[1]);
  assert.equal(merchantCalls.at(-1).command,'CANCEL TEXT 987654321a');
  for(const [request,expected] of [
    ['Admissions are now open!','Set status to Open'],
    ['Admissions are open for 2027','Set status to Open for 2027'],
    ['Admissions for 2028 are closed','Set status to Closed for 2028'],
    ['We are now accepting applications for 2027','Set status to Open for 2027'],
    ['Please close admissions','Set status to Closed'],
    ['Our fees are $150 per term','Set fees to $150 per term'],
    ['Our school motto is Learn and Grow','Set motto to Learn and Grow'],
    ['Update our term dates','SCHOOL EDITOR'],
    ['Can you make our welcome message warmer?','Edit welcome — make our welcome message warmer'],
    ['Please post a notice: Sports day is on Thursday.','Set notice to Sports day is on Thursday.']
  ]){
    await chat(request);
    assert.equal(merchantCalls.at(-1).command,expected);
  }
  await chat('Please update our fees');
  assert.match((await chat('cancel')).text.body,/cleared/);
  console.log('School conversation, follow-up wording, approval buttons, cancellation and editor handoff passed');
  const banner=pictured(4,phone);
  banner.image.caption='Use this picture as my website banner';
  assert.equal((await next(banner)).interactive.header.image.id,'4');
  assert.equal(merchantCalls.at(-1).command,'SITE BANNER');
  const options=(await next(pictured(5,phone))).interactive.action.buttons;
  assert.deepEqual(options.map(b=>b.reply.title),['Logo','Banner','Gallery']);
  assert.equal((await tap(options[0])).interactive.header.image.id,'5');
  assert.equal(merchantCalls.at(-1).command,'SITE LOGO');
  assert.match((await tap(options[1])).text.body,/expired/);
  assert.match((await chat('I want to change my banner')).text.body,/Send the photo/);
  assert.equal((await next(pictured(6,phone))).interactive.header.image.id,'6');
  assert.equal(merchantCalls.at(-1).command,'SITE BANNER');
  await next(pictured(5,phone));
  assert.equal((await chat('Please put this in my gallery')).interactive.header.image.id,'5');
  assert.equal(merchantCalls.at(-1).command,'ADD GALLERY');
  assert.match((await chat('Add Red dress for $25')).text.body,/How many/);
  await chat('4');
  assert.equal(merchantCalls.at(-1).command,'ADD PRODUCT Red dress | 25 | 4');
  const price=(await chat('Change the price of Red dress to $22')).interactive;
  assert.match((await chat('yes')).text.body,/buttons/);
  assert.equal(merchantCalls.at(-1).action,'editing');
  await chat('Change the price of Red dress to $22');
  assert.equal(merchantCalls.at(-1).command,'PRICE Red dress | 22');
  await tap(price.action.buttons[1]);
  assert.equal(merchantCalls.at(-1).command,'CANCEL PRODUCT 123456789a');
  await tap(price.action.buttons[0]);
  assert.equal(merchantCalls.at(-1).command,'CONFIRM 123456789a');
  await chat('Mark Red dress as sold');
  assert.equal(merchantCalls.at(-1).command,'SOLD Red dress');
  await chat('Set stock for Red dress to 6');
  assert.equal(merchantCalls.at(-1).command,'STOCK Red dress | 6');
  const words=await chat('Please make my About section friendlier');
  assert.match(merchantCalls.at(-1).command,/Edit about/);
  await tap(words.interactive.action.buttons[0]);
  assert.equal(merchantCalls.at(-1).command,'SAVE TEXT 987654321a');
  const unclear=pictured(6,phone);
  unclear.image.caption='Make this a logo or banner';
  assert.equal((await next(unclear)).interactive.action.buttons.length,3);
  await chat('cancel');
  for(const phrase of ['Actually, forget it','Never mind',"Don't change that",'Leave it as it is','I’ve changed my mind']){
   await db.prepare('UPDATE turns SET ts=ts-120 WHERE phone=?').bind(phone).run();
   assert.match((await chat('Change my banner')).text.body,/Send the photo/);
   assert.match((await chat(phrase)).text.body,/cleared/);
   assert.equal(await db.prepare('SELECT * FROM control WHERE key=?').bind('edit:'+phone).first(),null);
  }
  assert.equal((await next(pictured(5,phone))).interactive.action.buttons.length,3);
  await chat('cancel');
  assert.equal((await db.prepare("SELECT * FROM control WHERE key=?").bind('edit:'+phone).first()),null);
  console.log('Conversational captions, follow-up photos, stock, price, copy, one-time buttons and cancellation passed');
  const stored=JSON.stringify(await db.prepare('select * from turns where phone=?').bind(phone).all());
  assert.ok(!stored.includes(code)&&!stored.includes('Test Merchant')&&!stored.includes('Red dress')&&!stored.includes('abc1234567'));
  assert.match(await send('UNLINK WEBSITE'),/access is off/);
  assert.equal(merchantCalls.at(-1).action,'unlink');
  const count=merchantCalls.length;
  await send('STOP');
  assert.equal(merchantCalls.length,count+1);
  assert.equal(merchantCalls.at(-1).action,'unlink');
  console.log('Merchant pairing, privacy, status, unlink and STOP passed');
 }
 {
  const phone='263777111987';
  const say=async(text,extra={})=>{
   const n=sent.length;
   await db.prepare("UPDATE turns SET ts=ts-120 WHERE phone=? AND ts>=unixepoch()-60").bind(phone).run();
   assert.equal(await post([{...msg(text,randomUUID(),phone),...extra}]),200);
   await wait(n+1);
   return JSON.stringify(sent.at(-1));
  };
  for(const q of ['How much?', 'How much is it?', 'What are your prices?', 'How much are websites?']){
   assert.match(await say(q),/US\$25.*US\$45.*US\$30.*US\$50/);
  }
  const old=sent.length;
  await post([msg('How much?',randomUUID(),'263777000009')]);await wait(old+1);
  assert.match(sent.at(-1).interactive.body.text,/co.zw US\$30.*com US\$50/);
  assert.doesNotMatch(sent.at(-1).interactive.body.text,/US\$25|US\$45/);
  assert.match(await say('I saw your advert.',{referral:{source_type:'ad',source_id:'321'}}),/sample photos/);
  assert.match(await say('Create my website'),/business name/);
  assert.equal(JSON.parse(await db.prepare('SELECT value FROM control WHERE key=?').bind('sales:'+phone).first('value')).source,'321');
  {
   const number='263777000008',before=sent.length;
   await post([msg('I want to claim my website.',randomUUID(),number)]);await wait(before+1);
   const menu=sent.at(-1).interactive;
   assert.match(menu.body.text,/Prepared a.*[\s\S]*Prepared b/);
   const choice={...msg('',randomUUID(),number),type:'interactive',interactive:{list_reply:menu.action.sections[0].rows[1]}};
   await post([choice]);await wait(before+2);
   assert.equal(sent.at(-1).interactive.action.parameters.url,'https://second.sale.co.zw/?preview_token=fixture');
   assert.doesNotMatch(JSON.stringify(await db.prepare('SELECT * FROM turns WHERE phone=?').bind(number).all()),/preview_token|Prepared b/);
   await post([{...choice,id:'wamid.'+randomUUID()}]);await wait(before+3);
   assert.match(sent.at(-1).text.body,/expired/);
  }
  const lulu=await say('My company is Lulu Beauty Studio in Harare. We do braids, makeup and nails. I want customers to book through WhatsApp.');
  assert.match(lulu,/Lulu Beauty Studio/);
  const details=await db.prepare('SELECT brand,category,step FROM chats WHERE phone=?').bind(phone).first();
  assert.equal(details.brand,'Lulu Beauty Studio');
  assert.equal(details.category,'beauty-salon');
  assert.match(details.step,/Harare/);
  assert.match(details.step,/braids, makeup and nails/);
  assert.match(details.step,/WhatsApp bookings/);
  await say('Forget progress');
  await say('',{type:'interactive',interactive:{button_reply:sent.at(-1).interactive.action.buttons[0].reply}});
  assert.match(await say('Show my orders'),/#123456/);
  const choose=async i=>say('',{type:'interactive',interactive:{button_reply:sent.at(-1).interactive.action.buttons[i].reply}});
  assert.match(await choose(0),/customer received/);
  assert.match(await choose(1),/No change/);
  assert.match(await say('Shona'),/Mitengo/);
  assert.match(await choose(1),/Gore rokutanga/);
  assert.match(await say('Ndebele'),/Intengo/);
  assert.match(await choose(1),/Umnyaka/);
  await say('English');
  assert.match(await say('Feedback'),/helpful/);
  await say('',{type:'interactive',interactive:{list_reply:sent.at(-1).interactive.action.sections[0].rows[4]}});
  assert.equal(JSON.parse(await db.prepare("select value from control where key=?").bind('score:'+phone).first('value')).stars,5);
  assert.match(await say('My progress'),/Choose where/);
  assert.match(await choose(2),/Forget your/);
  assert.match(await choose(0),/progress cleared/);
  console.log('Shop review and cancel, language choices, satisfaction and memory passed');
  assert.match(await say('Christmas website',{referral:{source_type:'ad',source_id:'974'}}),/US\$25/);
  await say('I have a salon in Bulawayo');
  assert.match(await say('Demo: Bloom Studio'),/Review your preview/);
  assert.match(await say('APPROVE DESIGN'),/three/);
  assert.match(await say('Check bloom.co.zw, blossoming.co.zw, spa.co.zw'),/Preliminary/);
  assert.match(await say('OWN myshop.net'),/Ownership/);
  assert.match(await say('Is bloomstudio.com available?'),/US\$45/);
  assert.match(await say('CONFIRM DOMAIN'),/Pay with EcoCash/);
  assert.match(await say('RESUME CHECKOUT'),/Pay with EcoCash/);
  const record=JSON.parse(await db.prepare("SELECT value FROM control WHERE key=?").bind('sales:'+phone).first('value'));
  assert.equal(record.direct.source,'974');
  assert.equal(record.direct.names[0],'bloomstudio.com');
  const press=async button=>say('',{type:'interactive',interactive:{button_reply:button}});
  const pick=i=>sent.at(-1).interactive.action.buttons[i].reply;
  assert.match(await press(pick(0)),/EcoCash USD number/);
  assert.match(await press(pick(1)),/mobile number/);
  assert.match(await say('0772000000'),/email/);
  assert.match(await say('test@example.test'),/six-digit/);
  assert.match(await say('128334'),/2222|0000/);
  const abandoned=pick(0);
  assert.match(await say('Actually forget it'),/Checkout paused/);
  assert.match(await press(abandoned),/expired/);
  assert.equal(merchantCalls.filter(x=>x.op==='pay').length,0);
  await say('Pay with EcoCash');
  await say('My WhatsApp number');
  const confirmPay=pick(0);
  assert.match(await press(confirmPay),/Approve US\$45/);
  assert.match(await press(confirmPay),/expired/);
  assert.equal(merchantCalls.filter(x=>x.op==='pay').length,1);
  assert.equal(await db.prepare("SELECT count(*) n FROM turns WHERE phone=? AND (input LIKE '%128334%' OR kind LIKE '%128334%' OR output LIKE '%128334%' OR input LIKE '%@%')").bind(phone).first('n'),0);
  assert.match(await say('I have paid'),/pending/);
  assert.match(await say('Hello'),/Resume checkout/);
  assert.match(await say('Get my receipt'),/document/);
  assert.equal(sent.at(-1).document.filename,'website-receipt.pdf');
  assert.match(await say('I want to build another website'),/business name/);
  const intro=await say('I run a construction company in Bulawayo called Junza Construction. We specialise in residential building, renovations and paving.');
  assert.match(intro,/Junza Construction/);
  const demoUrl=sent.at(-1).interactive.action.parameters.url;
  const stored=JSON.parse(await db.prepare("SELECT value FROM control WHERE key=?").bind('brief:'+demoUrl.split('/').at(-1)).first('value'));
  assert.match(stored.description,/paving/);
  assert.match(await say('We build houses and renovate offices.'),/interactive/);
  const updated=sent.at(-1).interactive.action.parameters.url.split('/').at(-1);
  assert.equal(JSON.parse(await db.prepare("SELECT value FROM control WHERE key=?").bind('brief:'+updated).first('value')).description,'We build houses and renovate offices.');
  assert.equal(stored.city,'Bulawayo');assert.match(stored.offer,/paving/);
  await say('Monday to Friday 8am to 5pm, Saturday 9am to 1pm');
  const hoursID=sent.at(-1).interactive.action.parameters.url.split('/').at(-1);
  const hours=JSON.parse(await db.prepare("SELECT value FROM control WHERE key=?").bind('brief:'+hoursID).first('value'));
  assert.match(hours.hours,/Monday.*Saturday.*1pm/);
  const previous=followups.at(-1).interactive.action.buttons[0].reply;
  assert.match(await say('I love it'),/three/);
  assert.match(await press(previous),/expired/);
  assert.match(await say('taken.co.zw, junza.co.zw, junzazw.co.zw'),/appears taken/);
  const mixed=JSON.parse(await db.prepare("SELECT value FROM control WHERE key=?").bind('sales:'+phone).first('value'));
  assert.deepEqual(mixed.direct.names,['junza.co.zw','junzazw.co.zw']);
  await db.prepare("UPDATE chats SET state='human' WHERE phone=?").bind(phone).run();
  assert.match(await say('Christmas website offer'),/US\$25/);
  assert.equal(await db.prepare("SELECT state FROM chats WHERE phone=?").bind(phone).first('state'),'bot');
  console.log('Native buttons, payer, private code, replay prevention, PDF payload, project reset, construction brief, handoff and mixed choices passed');

  const demoText='Test EcoCash '+'a'.repeat(16)+'-'+'b'.repeat(32);
  assert.match(await say(demoText),/real money/);
  const testButton=sent.at(-1).interactive.action.buttons[0].reply;
  assert.equal(merchantCalls.at(-1).confirm,undefined);
  assert.match(await press(testButton),/DECLINE/);
  assert.match(await press(testButton),/expired/);
  assert.equal(merchantCalls.filter(x=>x.op==='prompt-demo'&&x.confirm).length,1);
  const f=new FormData();
  for(const [k,v] of Object.entries({permission:'yes',template:'beauty-salon',brand:'Salon Two',description:'Hair care in Harare',phone}))f.set(k,v);
  f.append('image',new Blob([photoBytes(1)],{type:'image/png'}),'one.png');
  f.append('logo',new Blob([photoBytes(2)],{type:'image/png'}),'two.png');
  const upload=async u=>{const r=new Request(u,{method:'POST',body:f});return mf.dispatchFetch(u,{method:'POST',body:await r.arrayBuffer(),headers:Object.fromEntries(r.headers)})};
  assert.equal((await upload('https://api.websites.co.zw/create')).status,404);
  const studio=await (await upload('https://studio.internal/create')).json();
  assert.ok(studio.url,JSON.stringify(studio));
  assert.match(await (await mf.dispatchFetch(studio.url)).text(),/Hair care in Harare/);
  const sid=studio.url.split('/').at(-1);
  const record2=await db.prepare('SELECT * FROM wa_demos WHERE id=?').bind(sid).first();
  assert.equal(record2.n,2);
  assert.ok(record2.expires<=now+86460);
  assert.match(await (await mf.dispatchFetch(studio.url)).text(),/og:image/);
  assert.match(await say('GO LIVE '+sid),/Salon Two/);
  assert.match(await say('salontwo.co.zw'),/Confirm domain/);
  assert.match(await say('CONFIRM DOMAIN'),/Pay with EcoCash/);
  console.log('Studio private route, direct upload, 24-hour preview, social tags and sender checkout passed');
  assert.match(await say("I've been debited twice"),/don’t pay again/);
  const ticket=()=>db.prepare("select value from control where key=?").bind('case:'+phone).first('value').then(JSON.parse);
  const t=await ticket();
  assert.equal(t.priority,'Urgent');
  assert.ok((await say('Where is my ticket?')).includes(t.ref));
  const update=async status=>mf.dispatchFetch(url+'/inbox/api',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+staffKey},body:JSON.stringify({op:'case',phone,body:{...await ticket(),status}})});
  assert.equal((await update('Investigating')).status,200);
  assert.match(await say('Ticket status'),/Investigating/);
  await say('BOT');
  assert.match(await say('Pay with EcoCash'),/still open/);
  assert.equal((await update('Resolved')).status,200);
  assert.match(await say('Ticket status'),/Resolved/);
  assert.match(await say('Reopen ticket'),new RegExp(t.ref));
  assert.equal((await ticket()).status,'Open');
  console.log('Urgent case, status, staff assignment, bot resume, payment hold, resolution and reopen passed');
  console.log('Christmas ad, salon demo, approval, local choices, own domain, .com, checkout and resume passed');
 }
 // Exact reported incident through signed webhook, persisted demo, revisions and checkout transfer.
 {
  const phone='263777000111';
  const say=async text=>{const n=sent.length;await post([msg(text,randomUUID(),phone)]);await wait(n+1);return sent.at(-1)};
  const demoId=r=>r.interactive.action.parameters.url.split('/').at(-1);
  const brief=async id=>JSON.parse(await db.prepare('SELECT value FROM control WHERE key=?').bind('brief:'+id).first('value'));
  let r=await say('Tameka Butchery in Gwanda, we sell beef, poultry,pork and veal. We also do braai shisanyama catering services. I want customers to buy online');
  const first=demoId(r),original=await brief(first);
  assert.equal(original.city,'Gwanda');assert.equal(original.products.length,4);assert.equal(original.services[0].name,'braai shisanyama catering services');
  const page=await (await mf.dispatchFetch(r.interactive.action.parameters.url)).text();
  assert.match(page,/Gwanda/);assert.match(page,/beef/);assert.match(page,/braai shisanyama/);assert.match(page,/example-illustration.jpg/);
  assert.doesNotMatch(page,/Bulawayo|<script>/);
  r=await say("Can you change to say Gwanda, I didn't say we are in Bulawayo");
  const revised=demoId(r);
  assert.notEqual(revised,first);assert.equal((await brief(revised)).city,'Gwanda');
  assert.deepEqual((await brief(revised)).products,original.products);
  const n=sent.length;await post([pictured(1,phone)]);await wait(n+1);
  r=await say('USE PHOTOS');const final=demoId(r);assert.notEqual(final,revised);
  const photoPage=await (await mf.dispatchFetch(r.interactive.action.parameters.url)).text();
  assert.match(photoPage,/data:image|\/demo\/[a-f0-9]+\/0/);assert.doesNotMatch(photoPage,/Bulawayo|example-illustration.jpg/);
  await say('APPROVE DESIGN');await say('tamekafixture.co.zw');await say('CONFIRM DOMAIN');
  const native=JSON.parse(await db.prepare('SELECT value FROM control WHERE key=?').bind('native:'+phone).first('value'));
  const manifest=await (await mf.dispatchFetch('https://transfer.internal/draft',{method:'POST',body:JSON.stringify({secret:native.secret})})).json();
  assert.equal(manifest.id,final);assert.equal(manifest.city,'Gwanda');assert.equal(manifest.n,1);assert.deepEqual(manifest.products,original.products);
  assert.equal(manifest.services[0].name,'braai shisanyama catering services');assert.equal(manifest.onlineSelling,true);
  assert.equal(manifest.direct.names[0],'tamekafixture.co.zw');
  console.log('Tameka signed webhook, exact correction, customer photo, design approval and checkout transfer passed');
 }
 await db.prepare("DELETE FROM control WHERE key='matched_phone'").run();
 await db.prepare("UPDATE control SET value='off' WHERE key='mode'").run();
 assert.equal(await post([msg('private')]),503);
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


import {eligible} from './meta.mjs';
const expected={META_TARGET_APP:'example',LOOKUP_ID:'phone'};
const ready={appId:'example',hasMatchingSecret:true,sameApp:false,user:{expectedName:true},phone:{id:'phone',status:'CONNECTED',verification:'VERIFIED',platform:'CLOUD_API',send:'LIMITED'},directory:{match:true,count:1,more:false},basic:'exact',linked:true,otherApps:0,override:null,callback:{active:true,messages:true,host:'yasibo.app.n8n.cloud'},scopes:['whatsapp_business_management','whatsapp_business_messaging'].map(permission=>({permission,status:'granted'}))};
assert.equal(eligible(expected,ready),true);
for(const diff of [{directory:{match:true,count:2}},{appId:'other'},{override:'other'},{otherApps:1},{scopes:[]},{callback:null},{phone:{...ready.phone,send:'BLOCKED'}}])assert.ok(!eligible(expected,{...ready,...diff}));
console.log('Account-specific preflight passed');


const targetID='212121212121',accountID='3434343434',appID='54545454',name='Test App';
let override='',posts=0;
const mf2=new Miniflare({modules:true,scriptPath:'worker.mjs',compatibilityDate:'2025-09-01',d1Databases:['DB'],
 bindings:{META_TARGET_APP:appID,WABA_ID:accountID,LOOKUP_ID:targetID,TARGET_NUMBER:'15550000000',WHATSAPP_CANDIDATE_TOKEN:'new',WHATSAPP_VERIFY_TOKEN:secret,META_CANDIDATE_APP_SECRET:'new_secret',WHATSAPP_ACCESS_TOKEN:'old'},
 outboundService:async req=>{
  const u=new URL(req.url),p=u.pathname.slice('/v24.0/'.length);
  const number={id:targetID,display_phone_number:'+1 555 000 0000',status:'CONNECTED',code_verification_status:'VERIFIED',platform_type:'CLOUD_API',health_status:{can_send_message:'LIMITED',entities:[{entity_type:'WABA',id:accountID}]}};
  if(req.method==='POST'){
   assert.equal(req.headers.get('authorization'),'Bearer new');assert.equal(p,accountID+'/subscribed_apps');
   const v=await req.json();
   assert.equal(v.verify_token,secret);assert.equal(v.override_callback_uri,url+'/websites');
   posts++;override=v.override_callback_uri;return Response.json({success:true});
  }
  const fixtures={
   app:{id:req.headers.get('authorization')==='Bearer new'?appID:'123',name},
   me:{name:'WebsitesZimbabweAutomation',id:'mock'},
   'me/permissions':{data:ready.scopes},
   [accountID]:{name:'Test'},
   [targetID]:number,
   [accountID+'/phone_numbers']:{data:[number]},
   [accountID+'/subscribed_apps']:{data:[{whatsapp_business_api_data:{id:appID},override_callback_uri:override}]},
   [appID+'/subscriptions']:{data:[{object:'whatsapp_business_account',callback_url:'https://yasibo.app.n8n.cloud/example',active:true,fields:[{name:'messages'}]}]},
  };
  return Response.json(fixtures[p]||{error:{code:400}});
 }});
try{
 const db=await mf2.getD1Database('DB');
 for(const q of readFileSync('schema.sql','utf8').split(';'))if(q.trim())await db.prepare(q).run();
 await db.prepare("UPDATE control SET value='idle' WHERE key='probe'").run();
 const run=async()=>{await mf2.dispatchFetch(url+'/health');await sleep(450)};
 await run();assert.equal(posts,0);
 const request=async delta=>db.prepare("INSERT INTO control VALUES ('cutover_once',?)").bind(JSON.stringify({phone:targetID,account:accountID,app:appID,deadline:Math.floor(Date.now()/1000)+delta})).run();
 await request(-20);await run();assert.equal(posts,0);
 await request(120);await run();await run();
 assert.equal(posts,1);
 assert.equal(await db.prepare("SELECT value FROM control WHERE key='mode'").first('value'),'inbound');
 assert.equal(JSON.parse(await db.prepare("SELECT value FROM control WHERE key='candidate_probe'").first('value')).routed,true);
 console.log('Simulated switch, readback, expired request and replay protection passed');
}finally{await mf2.dispose()}

{
 const {draftIntro}=await import('./gallery.mjs');
 const facts={description:'We make scarves',city:'Harare',offer:'Scarves'};
 const out=await draftIntro({AI:{run:async()=>({response:{about:'We make scarves in Harare.',tagline:'Harare scarves'}})}},'Example',facts);
 assert.equal(out.copyAbout,'We make scarves in Harare.');
 assert.deepEqual(await draftIntro({},'Example',facts,{...facts,...out,brand:'Example'}),out);
 assert.deepEqual(await draftIntro({AI:{run:async()=>{throw Error()}}},'Example',facts),{});
 console.log('WhatsApp demo copy, reuse and failure handling passed');
}
