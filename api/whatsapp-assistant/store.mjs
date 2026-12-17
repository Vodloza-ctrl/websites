import {sendUpdate} from './meta.mjs';
import {isStop,redact,saveBrief} from './sales.mjs';
import {download,mediaRow,prepare,deliver} from './gallery.mjs';
export const sql=(env,q,...p)=>env.DB.prepare(q).bind(...p);
const time=()=>Math.floor(Date.now()/1000);
export const mode=async e=>!e.PHONE_ID?'off':(await sql(e,"SELECT value FROM control WHERE key='mode'").first())?.value;
export async function ingest(e,ctx,data){
 const enabled=await mode(e)==='inbound';
 const pending=new Set(),writes=[];let tracked=false;
 const commit=async()=>{if(writes.length)await e.DB.batch(writes.splice(0))};
 for(const entry of data.entry)for(const {value:v} of entry.changes){
  for(const r of (Array.isArray(v.statuses)?v.statuses:[])){
   const rank=['','sent','failed','delivered','read'].indexOf(r.status);
   if(rank<1 || typeof r.id!=='string'||!r.id.startsWith('wamid.'))continue;
   tracked=true;writes.push(sql(e,'INSERT INTO receipts(graph_id,ts,status,code,rank) VALUES(?,?,?,?,?) ON CONFLICT(graph_id) DO UPDATE SET status=excluded.status,rank=excluded.rank,code=excluded.code,ts=excluded.ts WHERE excluded.rank>receipts.rank',r.id,time(),r.status,Number(r.errors?.[0]?.code)||0,rank));
   if(writes.length>=25)await commit();
  }
  if(!enabled)continue;
  for(const m of (Array.isArray(v.messages)?v.messages:[])){
   if(!/^[1-9]\d{7,14}$/.test(m?.from)||!/^wamid\.[\w+/=-]{5,480}$/.test(m?.id)||!/^\d{10}$/.test(m.timestamp)
     ||Number(m.timestamp)<(e.SINCE||0)||time()-Number(m.timestamp)>900||Number(m.timestamp)>time()+120||['system','unsupported','reaction'].includes(m.type))continue;
   if(v.contacts?.length&&!v.contacts.some(c=>c.wa_id===m.from))continue;
   const action=/^wcz:(demo|stop|lenni):[a-f0-9-]{36}$/.exec(m.button?.payload||'')?.[1];
   const body=({stop:'STOP',demo:'View my demo',lenni:'Talk to Lenni'})[action]||m.text?.body||m.interactive?.button_reply?.title||m.interactive?.list_reply?.title||m.button?.text;
   const kind=body?'text':m.type==='image'?'image':'media';
   const link=String(body||'').trim().match(/^WEBSITE UPDATES ([a-f0-9]{32})$/i);
   if(link && await sql(e,'SELECT 1 FROM turns WHERE mid=?',m.id).first())continue;
   const command=m.type==='text'?String(body||'').trim().toUpperCase():'';
   const code=/^LINK MY WEBSITE ([A-F0-9]{48})$/.exec(command);
   let merchant=({'MY SITE':'status','MERCHANT HELP':'help','UNLINK WEBSITE':'unlink'})[command];
   if(/^LINK MY WEBSITE\b/.test(command)){
    merchant='help';
    if(code){
     const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code[1].toLowerCase()));
     merchant=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    }
   }
   const productText=String(m.type==='image'?m.image?.caption||'':m.type==='text'?body||'':'').trim();
   if(/^(?:MY PRODUCTS(?: \d+)?$|ADD PRODUCT\b|REMOVE PRODUCT\b|CANCEL PRODUCT$|CONFIRM [a-f0-9]{10}$|(?:STOCK|PRICE)\s+[^|]+\||SOLD\s+#|PHOTO\s+#)/i.test(productText)){
    const media=m.type==='image'?{media:m.image?.id,digest:m.image?.sha256}:null;
    merchant='products:'+JSON.stringify({command:productText.length>180?'HELP':productText,media});
   }
   if(m.type==='text'&&/^(?:MY TEXT$|EDIT TEXT$|SAVE TEXT [a-f0-9]{10}$|CANCEL TEXT$|(?:edit|change|rewrite|improve|shorten|expand|fix(?: (?:the )?(?:grammar|spelling) (?:in|on|of))?|write|make|set)\s+(?:(?:my|the|website|our)\s+)*(?:about(?: us)?|tagline|headline|introduction|services)\b)/i.test(productText)){
    merchant='copy:'+JSON.stringify(productText.length<=600?productText:'MY TEXT');
   }
   const imageButton=m.type==='interactive'&&/^wzi:(save|cancel):([a-f0-9]{10})$/.exec(m.interactive?.button_reply?.id||'');
   const imageCmd=imageButton?imageButton[1]+' IMAGE '+imageButton[2]:productText;
   if(/^(?:SITE (?:LOGO|BANNER)|ADD GALLERY|REPLACE GALLERY\b.*)$/i.test(imageCmd)||
      (m.type!=='image'&&/^(?:MY IMAGES|(?:SAVE|CANCEL) IMAGE(?: [a-f0-9]{10})?|(?:SHOW|REMOVE) SITE (?:LOGO|BANNER)|(?:MOVE|REMOVE|SHOW) GALLERY\b.*|SITE COLOU?R\b.*)$/i.test(imageCmd))){
    const media=m.type==='image'?{media:m.image?.id,digest:m.image?.sha256}:null;
    merchant='images:'+JSON.stringify({command:imageCmd.length>80?'MY IMAGES':imageCmd,media});
   }
   const input=merchant?'[merchant request]':link?(await acceptUpdates(e,m.from,link[1].toLowerCase())?'[linked updates]':'[link expired]'):body?(/^GO LIVE [a-f0-9]{32}$/i.test(String(body).trim())?String(body).trim():redact(String(body).trim())):kind==='image'?'[photo]':'[media]';
   if(!input)continue;
   writes.push(sql(e,"INSERT OR IGNORE INTO turns(mid,phone,ts,input,kind) VALUES(?,?,?,?,?)",m.id,m.from,+m.timestamp,input,merchant?"merchant:"+merchant:link?"account":kind));
   const attach=!merchant&&mediaRow(e,m);
   if(attach)writes.push(attach);
   writes.push(sql(e,'INSERT INTO chats(phone,last_in) VALUES(?,?) ON CONFLICT(phone) DO UPDATE SET last_in=max(last_in,excluded.last_in)',m.from,+m.timestamp));
   pending.add(m.from);
   if(writes.length>=24)await commit();
  }
 }
 await commit();
 if(e.RECOVERY && (pending.size||tracked))await schedule(e,pending.size>0);
 if(pending.size)ctx.waitUntil(Promise.allSettled(Array.from(pending).slice(0,5).map(phone=>drain(e,phone))));
}
export async function drain(e,phone){
 const lease=crypto.randomUUID();
 const chat=await sql(e,"UPDATE chats SET lease=?,until_at=unixepoch()+60 WHERE phone=? AND until_at<unixepoch() RETURNING *",lease,phone).first();
 if(!chat)return;
 try{
  for(let n=0,work=0;n<12&&work<4;n++){
   const m=await sql(e,"SELECT * FROM turns WHERE phone=? AND status='queued' ORDER BY seq LIMIT 1",phone).first();
   if(!m)break;
   if(m.kind!=='image'&&m.kind!=='media')work++;
   if((time()-m.ts>900&&!isStop(m.input)) || (m.source==='staff' && chat.last_in<=time()-85500)){
    await sql(e,"UPDATE turns SET status='expired',finish=unixepoch() WHERE seq=?",m.seq).run();continue;
   }
   const history=await sql(e,"SELECT input,output,kind FROM turns WHERE phone=? AND ts>unixepoch()-86400 AND source='customer' AND status='accepted' AND model NOT IN ('handoff','concept','merchant') ORDER BY seq DESC LIMIT 4",phone).all();
   let response;
   if(m.source==='staff')response={output:chat.state==='human'?m.output:'',model:'staff'};
   else if(m.kind.startsWith('merchant:'))response=await merchantRequest(e,phone,m,chat.state);
   else if(m.kind==='account')response={model:'account',output:chat.state==='stopped'?'':m.input==='[linked updates]'?
    'Website payment and domain updates are on. Reply STOP to unsubscribe.':'Link expired. Open your customer dashboard for a fresh link.'};
   else {
    const limited=await sql(e,"SELECT COUNT(*) n FROM turns WHERE phone=? AND ts>? AND seq<=?",phone,time()-60,m.seq).first();
    response=limited.n>15 && !isStop(m.input) && !/^(stop|human|unsubscribe|agent|lenni|talk to lenni|mira|yima|delete photos|clear photos|remove photos)$/i.test(m.input)?{output:'',model:'limited'}:await prepare(e,chat,m,history.results.reverse());
   }
   if(chat.state==='stopped')await sql(e,"DELETE FROM control WHERE key LIKE 'billing:%' AND CASE WHEN json_valid(value) THEN json_extract(value,'$.phone') END=?",phone).run();
   const {output}=response;
   const model=m.source==='customer'&&isStop(m.input)?'withdraw':response.model;
   if(model==='withdraw'&&e.MERCHANT)await merchantCall(e,{phone,action:'unlink'});
   const status=output?'sending':'silent';
   const claim=await e.DB.batch([
    sql(e,"UPDATE turns SET output=?,status=?,model=?,kind=CASE WHEN kind LIKE 'merchant:%' THEN 'merchant' ELSE kind END,finish=unixepoch() WHERE seq=? AND status='queued' AND EXISTS(SELECT 1 FROM chats WHERE phone=? AND lease=? AND revision=? AND until_at>unixepoch()) AND EXISTS(SELECT 1 FROM control WHERE key='mode' AND value='inbound')",model==='merchant'&&output?'[Merchant account reply]':output,status,model,m.seq,phone,lease,chat.revision),
    sql(e,"UPDATE chats SET category=?,brand=?,step=?,lang=?,state=?,until_at=unixepoch()+60 WHERE phone=? AND lease=? AND revision=? AND changes()=1",chat.category,chat.brand,saveBrief(chat),chat.lang,chat.state,phone,lease,chat.revision)
   ]);
   if(!claim[0].meta.changes)break;
   if(!output)continue;
   // Never retry ambiguous sends. Reconcile a delivery receipt or request staff review.
   let result;
   try{result=await deliver(e,phone,response)}
   catch{result={error:'uncertain'}}
   const gid=result?.messages?.[0]?.id||null;
   await sql(e,'UPDATE turns SET status=?,graph_id=?,error=?,finish=unixepoch() WHERE seq=?',gid?'accepted':'review',gid,gid?null:String(result.error||'unknown'),m.seq).run();
   if(!gid)break;
  }
 }finally{
  await sql(e,"UPDATE chats SET lease='',until_at=0 WHERE phone=? AND lease=?",phone,lease).run();
 }
}
// Queue only wake-ups. No message bodies, phone numbers or credentials.
export async function schedule(e,urgent){
 if(urgent)await e.RECOVERY.send('check',{delaySeconds:75});
 const now=time();
 const saved=await sql(e,"SELECT value FROM control WHERE key='cleanup'").first();
 if(Number(saved?.value)>now)return;
 await e.RECOVERY.send('cleanup',{delaySeconds:43200});
 await sql(e,"INSERT OR REPLACE INTO control VALUES('cleanup',?)",String(now+43200)).run();
}
export async function recover(e,cleanup){
 if(cleanup){
 await e.DB.batch([
  sql(e,"UPDATE turns SET status='review',error='interrupted' WHERE status='sending' AND finish<unixepoch()-120"),
  sql(e,"DELETE FROM turns WHERE ts<unixepoch()-2592000"),
  sql(e,"DELETE FROM chats WHERE last_in<unixepoch()-2592000 AND state!='stopped'"),
  sql(e,"DELETE FROM receipts WHERE ts<unixepoch()-2592000"),
  sql(e,"DELETE FROM control WHERE key LIKE 'trial:%' AND CASE WHEN json_valid(value) THEN json_extract(value,'$.expires') END<=unixepoch()"),
  sql(e,"DELETE FROM staff WHERE expires<unixepoch()"),
  sql(e,"DELETE FROM wa_media WHERE ts<unixepoch()-86400"),
  sql(e,"DELETE FROM wa_demos WHERE expires<=unixepoch()"),
  sql(e,"DELETE FROM wa_demo_options WHERE NOT EXISTS(SELECT 1 FROM wa_demos d WHERE d.id=wa_demo_options.id)")
 ]);
 await sql(e,"DELETE FROM control WHERE key='cleanup'").run();
 if(await sql(e,"SELECT 1 FROM turns UNION ALL SELECT 1 FROM receipts UNION ALL SELECT 1 FROM staff LIMIT 1").first())await schedule(e,false);
 }
 if(await mode(e)!=='inbound')return;
 await sql(e,"UPDATE turns SET status='review',error='interrupted' WHERE status='sending' AND finish<unixepoch()-60").run();
 const rows=await sql(e,"SELECT DISTINCT phone FROM turns WHERE status='queued' LIMIT 10").all();
 for(const {phone} of rows.results)await drain(e,phone);
 if(await sql(e,"SELECT 1 FROM turns WHERE status IN ('queued','sending') LIMIT 1").first())await schedule(e,true);
}

// Account keys are opaque HMACs. A link never contains the owner's email or phone.
async function acceptUpdates(e,phone,token){
 const row=await sql(e,"DELETE FROM control WHERE key=? RETURNING value",'billing-link:'+token).first();
 if(!row)return false;
 const {account,expires}=JSON.parse(row.value);
 if(expires<=time())return false;
 if((await sql(e,'SELECT state FROM chats WHERE phone=?',phone).first())?.state==='stopped')return false;
 await sql(e,'INSERT OR REPLACE INTO control VALUES(?,?)','billing:'+account,JSON.stringify({phone,since:time()})).run();
 return true;
}
export async function billing(req,e){
 if(await mode(e)!=='inbound')return Response.json({status:'offline'}, {status:503});
 const {account,action,title,detail,created,id}=await req.json();
 if(!/^[a-f0-9]{64}$/.test(account))return new Response('',{status:400});
 const key='billing:'+account;
 if(action==='link'||action==='disable'){
  await sql(e,"DELETE FROM control WHERE key LIKE 'billing-link:%' AND CASE WHEN json_valid(value) THEN json_extract(value,'$.account')=? OR json_extract(value,'$.expires')<=unixepoch() END",account).run();
  if(action==='disable'){
   await sql(e,'DELETE FROM control WHERE key=?',key).run();
   return Response.json({status:'off'});
  }
  const token=crypto.randomUUID().replaceAll('-','');
  await sql(e,'INSERT INTO control VALUES(?,?)','billing-link:'+token,JSON.stringify({account,expires:time()+600})).run();
  return Response.json({token});
 }
 if(action==='receipt'&&/^wamid\.[\w+/=-]+$/.test(id)){
  const r=await sql(e,'SELECT status FROM receipts WHERE graph_id=?',id).first();
  return Response.json({status:r?.status||'accepted'});
 }
 const row=await sql(e,'SELECT value FROM control WHERE key=?',key).first();
 if(!row)return Response.json({status:'off'});
 const {phone,since}=JSON.parse(row.value);
 const chat=await sql(e,'SELECT state,last_in FROM chats WHERE phone=?',phone).first();
 if(chat?.state==='stopped')return Response.json({status:'off'});
 if(action==='status')return Response.json({status:'linked',ending:phone.slice(-4)});
 if(action!=='send'||!title||!detail||!Number.isInteger(created)||created<since)return Response.json({status:'off'});
 if(chat?.state==='human')return Response.json({status:'paused'});
 return Response.json(await sendUpdate(e,phone,title,detail,chat?.last_in>time()-85500));
}

async function merchantCall(e,data,photo){
 let body=JSON.stringify(data);
 if(photo){
  const form=new FormData();
  form.append('data',body);
  form.append('photo',photo,'product');
  body=form;
 }
 const r=await e.MERCHANT.fetch('https://merchant.internal/',{method:'POST',body});
 if(!r.ok)throw Error('Merchant service unavailable');
 return r.json();
}
async function merchantRequest(e,phone,m,state){
 const key=m.kind.slice(9);
 const action=key.length===64?'prove':key;
 const dashboard='https://www.websites.co.zw/dashboard/customer.html#merchant';
 const reply=output=>({output:state==='stopped'?'':output,model:'merchant'});
 if(state==='stopped'&&action!=='unlink')return reply('');
 if(action==='help')return reply('Link your WhatsApp number in your dashboard. Send MY SITE for site status, MY IMAGES for photos, MY TEXT for writing help, MY PRODUCTS for catalogue commands or UNLINK WEBSITE to disconnect.\n'+dashboard);
 try{
  if(key.startsWith('copy:')){
   const result=await merchantCall(e,{phone,ts:m.ts,action:'copy',command:JSON.parse(key.slice(5))});
   return reply(result.text||'Send MY TEXT for help.');
  }
  if(key.startsWith('images:')){
   const data={phone,ts:m.ts,action:'images',...JSON.parse(key.slice(7))};
   let answer=await merchantCall(e,data);
   if(answer.media){
    let photo;
    try{photo=await download(e,answer.media,null,AbortSignal.timeout(14000))}
    catch{return reply('The photo could not be verified. Resend a JPEG or PNG up to 5 MB with the same website caption.')}
    answer=await merchantCall(e,data,photo);
   }
   return {...reply(answer.text||'Send MY IMAGES for help.'),imageChange:answer.code,ownerImage:answer.image,quote:m.mid};
  }
  if(key.startsWith('products:')){
   const data={phone,ts:m.ts,action:'products',...JSON.parse(key.slice(9))};
   let answer=await merchantCall(e,data);
   if(answer.media){
    let photo;
    try{photo=await download(e,answer.media,null,AbortSignal.timeout(14000))}
    catch{return reply('The photo could not be verified. Resend a WhatsApp JPEG or PNG under 5 MB with the product caption.')}
    answer=await merchantCall(e,data,photo);
   }
   return reply(answer.text||'Check MY PRODUCTS before retrying.');
  }
  const result=await merchantCall(e,{phone,ts:m.ts,action,proof:action==='prove'?key:undefined});
  if(action==='unlink')return reply('WhatsApp site access is off. Your website and billing settings are unchanged.');
  if(result.status==='confirm')return reply('Phone verified. Return to your dashboard now and tap Confirm link before the timer ends. Only confirm if you started this request.\n'+dashboard);
  if(result.status==='invalid')return reply('This code didn’t work. Return to your dashboard. If you see Confirm link, tap it. Otherwise tap Generate new code and send the new message from the number you entered within 10 minutes.\n'+dashboard);
  if(result.status!=='linked')return reply('To check your site, link this number from the owner dashboard.\n'+dashboard);
  const {site_name,status,plan}=result.site;
  const name=String(site_name||'Your website').replace(/[\x00-\x1f]/g,' ').slice(0,80);
  return reply(name+'\nWebsite status · '+status+'\nPlan · '+plan+'\n\nSwitch sites in your dashboard or send UNLINK WEBSITE to disconnect.\n'+dashboard);
 }catch{
  if(action==='unlink')throw Error('Retry unlink');
  return reply('Unable to check site access. Please check your dashboard.\n'+dashboard);
 }
}
