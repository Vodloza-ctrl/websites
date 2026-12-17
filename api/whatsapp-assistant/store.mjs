import {sendUpdate} from './meta.mjs';
import {isStop,redact,saveBrief} from './sales.mjs';
import {mediaRow,prepare,deliver} from './gallery.mjs';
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
   const input=link?(await acceptUpdates(e,m.from,link[1].toLowerCase())?'[linked updates]':'[link expired]'):body?(/^GO LIVE [a-f0-9]{32}$/i.test(String(body).trim())?String(body).trim():redact(String(body).trim())):kind==='image'?'[photo]':'[media]';
   if(!input)continue;
   writes.push(sql(e,"INSERT OR IGNORE INTO turns(mid,phone,ts,input,kind) VALUES(?,?,?,?,?)",m.id,m.from,+m.timestamp,input,link?"account":kind));
   const attach=mediaRow(e,m);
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
   const history=await sql(e,"SELECT input,output,kind FROM turns WHERE phone=? AND ts>unixepoch()-86400 AND source='customer' AND status='accepted' AND model NOT IN ('handoff','concept') ORDER BY seq DESC LIMIT 4",phone).all();
   let response;
   if(m.source==='staff')response={output:chat.state==='human'?m.output:'',model:'staff'};
   else if(m.kind==='account')response={model:'account',output:chat.state==='stopped'?'':m.input==='[linked updates]'?
    'Website payment and domain updates are on. Reply STOP to unsubscribe.':'Link expired. Open your customer dashboard for a fresh link.'};
   else {
    const limited=await sql(e,"SELECT COUNT(*) n FROM turns WHERE phone=? AND ts>? AND seq<=?",phone,time()-60,m.seq).first();
    response=limited.n>15 && !isStop(m.input) && !/^(stop|human|unsubscribe|agent|lenni|talk to lenni|mira|yima|delete photos|clear photos|remove photos)$/i.test(m.input)?{output:'',model:'limited'}:await prepare(e,chat,m,history.results.reverse());
   }
   if(chat.state==='stopped')await sql(e,"DELETE FROM control WHERE key LIKE 'billing:%' AND CASE WHEN json_valid(value) THEN json_extract(value,'$.phone') END=?",phone).run();
   const {output}=response;
   const model=m.source==='customer'&&isStop(m.input)?'withdraw':response.model;
   const status=output?'sending':'silent';
   const claim=await e.DB.batch([
    sql(e,"UPDATE turns SET output=?,status=?,model=?,finish=unixepoch() WHERE seq=? AND status='queued' AND EXISTS(SELECT 1 FROM chats WHERE phone=? AND lease=? AND revision=? AND until_at>unixepoch()) AND EXISTS(SELECT 1 FROM control WHERE key='mode' AND value='inbound')",output,status,model,m.seq,phone,lease,chat.revision),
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
