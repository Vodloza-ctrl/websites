import {drain,mode,sql,schedule} from './store.mjs';
import {respond,redact,loadBrief} from './sales.mjs';
import {isStop} from './sales.mjs';
import {origin,graph,meta} from './meta.mjs';
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export async function staff(req,e,ctx){
 const auth=req.headers.get('Authorization')||'';
 if(!/^Bearer [a-f0-9]{64}$/.test(auth)||req.method!=='POST'||req.headers.get('Origin')!==origin)return json({},401);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(auth.slice(7)))),x=>x.toString(16).padStart(2,'0')).join('');
 if(!await sql(e,'SELECT 1 FROM staff WHERE digest=? AND expires>unixepoch()',hash).first())return json({},401);
 if(+req.headers.get('Content-Length')>7100000)return json({},413);
 const {op,phone,body,requestId}=await req.json();
 if(op==='list'){
  const {results}=await sql(e,`SELECT phone,last_in,category,brand,lang,state,step,
   (SELECT value FROM control WHERE key='case:'||chats.phone) ticket,
   (SELECT json_extract(value,'$.stars') FROM control WHERE key='score:'||chats.phone AND json_extract(value,'$.expires')>unixepoch()) stars,
   (SELECT max(ts) FROM turns WHERE phone=chats.phone AND source='staff' AND kind LIKE 'tpl:%') lastTemplate,
   ${consentSQL} offers,
   (SELECT coalesce(json_extract(value,'$.site'),json_extract(value,'$.demo')) FROM control WHERE key='sales:'||chats.phone AND json_extract(value,'$.until')>unixepoch()) saleDemo,
   (SELECT json_extract(value,'$.stage')||' · '||coalesce(json_extract(value,'$.source'),'WhatsApp') FROM control WHERE key='sales:'||chats.phone AND json_extract(value,'$.until')>unixepoch()) sales,
   (SELECT count(*) FROM turns t LEFT JOIN receipts r ON t.graph_id=r.graph_id WHERE t.phone=chats.phone AND (t.status IN ('review','failed') OR r.status='failed')) failures,
   (SELECT t.source='staff' AND t.status='accepted' AND COALESCE(r.status,'')!='failed' FROM turns t LEFT JOIN receipts r ON t.graph_id=r.graph_id WHERE t.phone=chats.phone ORDER BY t.seq DESC LIMIT 1) answered
   FROM chats ORDER BY (coalesce(json_extract(ticket,'$.status'),'Resolved')!='Resolved') DESC,(json_extract(ticket,'$.priority')='Urgent') DESC,(state='human') DESC,last_in DESC LIMIT 150`,'grant:MARKETING').all();
  const ids=results.map(r=>r.saleDemo).filter(Boolean);
  let stages={};
  if(ids.length)try{
   const r=await e.MERCHANT.fetch('https://merchant.internal/',{method:'POST',body:JSON.stringify({action:'sales-stages',ids}),signal:AbortSignal.timeout(1800)});
   if(r.ok)stages=await r.json();
  }catch{}
  const rows=results.map(({step,saleDemo,...row})=>{
   if(stages[saleDemo]&&row.sales)row.sales=row.sales.replace(/^[^·]+/,stages[saleDemo]+' ');
   if(row.ticket){row.ticket=JSON.parse(row.ticket);row.ref=row.ticket.ref;row.topic=row.ticket.topic}
   row.stage=row.sales?.split(' · ')[0]||'enquiry';
   row.incomplete=row.stage==='checkout incomplete'||(row.stage==='checkout link'&&row.last_in<Math.floor(Date.now()/1000)-3600);
   row.follow=!!(row.incomplete&&row.offers&&row.state==='bot'&&(!row.ticket||row.ticket.status==='Resolved')&&(!row.lastTemplate||row.lastTemplate<Date.now()/1000-86400)&&stages[saleDemo]==='checkout incomplete');
   if(row.state!=='human')return row;
   const {brief}=loadBrief({step});
   return {...row,ref:row.ref||brief.ref||'',topic:row.topic||brief.topic||'Support',concept:!!brief.concept};
  });
  const metrics=await sql(e,`SELECT count(*) attempts,sum(t.status='accepted') accepted,
   sum(r.status IN ('delivered','read')) delivered,sum(r.status='read') readCount,
   sum(t.status IN ('review','failed') OR r.status='failed') failed,
   round(avg(CASE WHEN t.finish>=t.ts AND t.source='customer' THEN t.finish-t.ts END),1) seconds
   FROM turns t LEFT JOIN receipts r ON t.graph_id=r.graph_id
   WHERE t.ts>unixepoch()-604800 AND t.status IN ('accepted','review','failed')`).first();
  const activity=await sql(e,`SELECT
   (SELECT count(DISTINCT phone) FROM turns WHERE source='customer' AND ts>=unixepoch()-604800) inbound,
   (SELECT count(*) FROM control WHERE key LIKE 'sales:%' AND json_extract(value,'$.until')>unixepoch()
    AND json_extract(value,'$.source')<>'' AND json_extract(value,'$.source') NOT GLOB '*[^0-9]*') adProjects,
   count(CASE WHEN key LIKE 'milestone:preview:%' THEN 1 END) previews,
   count(CASE WHEN key LIKE 'milestone:approval:%' THEN 1 END) approvals,
   count(CASE WHEN key LIKE 'milestone:checkout:%' THEN 1 END) checkouts
   FROM control WHERE key LIKE 'milestone:%' AND CAST(value AS INTEGER)>=unixepoch()-604800`).first();
  Object.assign(metrics,activity);
  try{
   const totals=await e.MERCHANT.fetch('https://merchant.internal/',{method:'POST',body:JSON.stringify({action:'sales-counts'}),signal:AbortSignal.timeout(1800)});
   if(totals.ok){
    const {buyers,active,adBuyers}=await totals.json();
    Object.assign(metrics,{buyers,active,adBuyers});
   }
  }catch{} // Missing data must not appear as zero purchases.
  return json({rows,metrics,mode:await mode(e)});
 }
 if(op==='revoke'){await sql(e,'DELETE FROM staff WHERE digest=?',hash).run();return json({ok:true})}
 if(op==='sample' && typeof body==='string' && body.trim() && body.length<600){
  const r=await respond(e,{lang:'en',category:'',state:'bot',step:'',brand:''},{kind:'text',input:redact(body)},[]);
  return json({output:r.output,model:r.model});
 }
 if(!/^[1-9]\d{7,14}$/.test(phone))return json({},400);
 if(op==='catalog'||op==='manual'){
  if(op==='manual'&&body?.follow){
   if(body.template?.category!=='MARKETING')return json({error:'Choose an approved marketing template.'},409);
   const row=await sql(e,"SELECT coalesce(json_extract(value,'$.site'),json_extract(value,'$.demo')) id FROM control WHERE key=? AND json_extract(value,'$.until')>unixepoch()",'sales:'+phone).first();
   if(!row?.id)return json({},409);
   const check=await e.MERCHANT.fetch('https://merchant.internal/',{method:'POST',body:JSON.stringify({action:'sales-stages',ids:[row.id]})});
   if(!check.ok||(await check.json())[row.id]!=='checkout incomplete')return json({error:'Order changed. Refresh before following up.'},409);
  }
  try{return await manual(e,op,phone,body,requestId,hash)}
  catch{return json({error:'Could not confirm the request. Check history before retrying.'},503)}
 }
 if(op==='case'){
  const status=body?.status;
  if(!['Investigating','Waiting for customer','Resolved','Open'].includes(status)||!/^WZ-[A-F0-9]{8}$/.test(body?.ref||''))return json({},400);
  const key='case:'+phone;
  const [result]=await e.DB.batch([
   sql(e,`UPDATE control SET value=json_set(value,'$.assigned',?,'$.status',?,'$.updated',unixepoch(),'$.due',unixepoch()+CASE WHEN json_extract(value,'$.priority')='Urgent' THEN 900 ELSE 14400 END)
    WHERE key=? AND json_extract(value,'$.ref')=? AND json_extract(value,'$.updated')=? AND EXISTS(SELECT 1 FROM chats WHERE phone=? AND until_at<unixepoch() AND NOT EXISTS(SELECT 1 FROM turns WHERE phone=? AND status='queued'))`,
    'Staff '+hash.slice(0,6),status,key,body.ref,body.updated,phone,phone),
   sql(e,`INSERT OR REPLACE INTO control SELECT ?,value FROM control WHERE key=? AND changes()=1 AND json_extract(value,'$.status')='Resolved'`,'closed:'+phone+':'+body.ref,key)
  ]);
  return json({ok:!!result.meta.changes},result.meta.changes?200:409);
 }
 if(op==='history'){
  const rows=await sql(e,"SELECT t.ts,t.input,t.output,t.source,t.status,r.status AS delivery,COALESCE(t.error,r.code) AS code FROM turns t LEFT JOIN receipts r ON t.graph_id=r.graph_id WHERE t.phone=? ORDER BY t.seq DESC LIMIT 80",phone).all();
  return json(rows.results.reverse());
 }
 if(['human','bot'].includes(op)){
  const r=await sql(e,"UPDATE chats SET state=?,revision=revision+1,step=CASE WHEN ?='bot' AND json_valid(step) THEN json_remove(step,'$.brief.ref','$.brief.topic','$.brief.concept') ELSE step END WHERE phone=? AND state!='stopped' AND until_at<unixepoch() AND NOT EXISTS (SELECT 1 FROM turns WHERE phone=? AND status='queued')",op,op,phone,phone).run();
  return json({ok:!!r.meta.changes},r.meta.changes?200:409);
 }
 if(op==='send' && typeof body==='string' && body.trim() && body.length<=1400 && /^[a-f0-9-]{36}$/.test(requestId)){
  const r=await sql(e,"INSERT OR IGNORE INTO turns(mid,phone,ts,input,kind,output,source) SELECT ?,phone,unixepoch(),'','text',?,'staff' FROM chats WHERE phone=? AND state='human' AND last_in>unixepoch()-85500 AND EXISTS(SELECT 1 FROM control WHERE key='mode' AND value='inbound')",'staff:'+requestId,body.trim(),phone).run();
  if(!r.meta.changes)return json({},409);
  if(e.RECOVERY)await schedule(e,true);ctx.waitUntil(drain(e,phone));return json({queued:true});
 }
 return json({},400);
}
export function inbox(){
 const nonce=crypto.randomUUID();
 return new Response(page.replaceAll('CSPNONCE',nonce),{headers:{'Content-Type':'text/html;charset=UTF-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});
}
const page=String.raw`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Websites Zimbabwe · WhatsApp inbox</title>
<style nonce="CSPNONCE">
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui;color:#122e2a;background:#f3f6f3}header{background:#0a3731;color:white;padding:18px 5%;display:flex;align-items:center;gap:18px;flex-wrap:wrap}header b{flex:1}header span{font-size:13px}main{margin:32px auto;width:min(1100px,92%)}section,aside{background:white;padding:22px;border-radius:16px;border:1px solid #d6e1db}h1{font-size:26px;margin:0 0 8px}h2{font-size:18px;margin:0 0 14px}
button,input,textarea{font:inherit;padding:10px 14px;border-radius:9px;border:1px solid #baccc1;max-width:100%}textarea{width:100%;resize:vertical}button{cursor:pointer;color:white;background:#13654e;border:0;margin:3px 0}button:disabled{opacity:.5;cursor:default}button.alt{background:#e2f1e9;color:#0f4333}#setup{max-width:640px;margin:auto}#sql{font:14px/1.6 monospace;background:#eef5f0}#board{display:grid;grid-template-columns:310px 1fr;gap:16px}#list{max-height:64vh;overflow:auto}#list button{display:block;width:100%;text-align:left;white-space:pre-wrap;font-size:14px}#messages{height:46vh;overflow:auto;background:#f5f8f6;border-radius:10px;padding:14px;margin:14px 0}article{background:white;border:1px solid #dfebe2;white-space:pre-wrap;overflow-wrap:anywhere;width:fit-content;max-width:86%;padding:10px 14px;border-radius:12px;margin:8px 0}article.out{margin-left:auto;background:#d4f5e3}small{display:block;color:#46665b;font-size:12px}#notice{font-weight:600;color:#934004}#sample{margin-top:16px}#answer{white-space:pre-wrap;overflow-wrap:anywhere}[hidden]{display:none!important}@media(max-width:760px){#board{grid-template-columns:1fr}#list{max-height:20vh}main{margin:16px auto}section,aside{padding:15px}}
#search{width:100%;margin:8px 0}#list button{overflow-wrap:anywhere}#board>*{min-width:0}#context{color:#315449;margin:0 0 8px}#title{overflow-wrap:anywhere}#list .waiting{border-left:4px solid #d98b21}
dialog{border:0;padding:22px;border-radius:18px;width:min(92vw,490px);max-height:90vh;color:#173834}dialog::backdrop{background:#102a3277}dialog label,dialog strong,dialog small{display:block;margin:9px 0}dialog [hidden]{display:none}dialog select,dialog input{width:100%;padding:10px;border:1px solid #bdcfcb;border-radius:9px;background:white;font:inherit}#bubble{background:#dcf8c6;padding:15px;border-radius:14px;margin:14px 0;white-space:pre-wrap;overflow-wrap:anywhere}#bubble img{max-width:100%;max-height:240px;border-radius:10px}#bubble .quick{border-top:1px solid #abd3b6;padding-top:8px;margin-top:9px;text-align:center;color:#00634c}#check{font-weight:600}dialog button{margin:4px 0}
#summaryCards{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:9px;margin:12px 0}#summaryCards div{background:white;padding:12px 14px;border:1px solid #d7e5dd;border-top:3px solid #14825e;border-radius:8px;font-size:13px}#summaryCards strong{display:block;font-size:23px;letter-spacing:-.4px}#stats{margin-bottom:18px}#stats small{display:block;color:#445f56}#queue{width:100%;font:inherit;padding:10px;background:white;border:1px solid #b5c7bf;border-radius:8px}#insight{margin:10px 0;color:#174e43}#follow[hidden],#stats[hidden]{display:none!important}
</style>
<header><b>Websites Zimbabwe &nbsp; / &nbsp; WhatsApp</b><span id="mode">Staff inbox</span><button class="alt" id="logout" hidden>Disconnect</button></header>
<main><p id="notice" role="status"></p>
<section id="setup"><h1>Connect this browser</h1><p>Authorise your own session for 8 hours. In Cloudflare, open D1 → websites-whatsapp-assistant → Console. Run the statement below, then select Connect.</p><textarea id="sql" readonly rows="5" aria-label="Pairing statement"></textarea>
<p>Only run a statement generated here on your own device. It grants access to client conversations and replies. Closing the tab removes the local key.</p>
<button id="copy" class="alt">Copy statement</button> <button id="connect">Connect</button></section>
<div id="stats" hidden><div id="summaryCards"></div><small id="delivery"></small><small>Pipeline and ratings cover the current inbox, up to 150 conversations. The delivery summary covers the last seven days.</small></div>
<div id="board" hidden><aside><h2>Conversations</h2><div id="summary" role="status"></div><select id="queue" aria-label="Conversation queue"><option value="all">All conversations</option><option value="support">Open tickets</option><option value="leads">Enquiries and demos</option><option value="checkout">Incomplete checkout</option><option value="follow">Consented follow-ups</option><option value="review">Payment or delivery review</option><option value="won">Verified purchases</option><option value="low">Low ratings</option></select><input type="search" id="search"  aria-label="Search inbox" placeholder="Reference, business or phone"><button class="alt" id="refresh">Refresh</button><div id="list"></div></aside>
<section><h2 id="title">Choose a conversation</h2><div id="insight"></div><button id="follow" hidden>Review checkout follow-up</button><p id="context"></p><button id="take" class="alt" disabled>Take over</button> <button id="resume" class="alt" disabled>Resume assistant</button><div id="casePanel" hidden><p id="caseInfo" role="status"></p><button id="investigate">Assign to me</button> <button id="waiting">Waiting for customer</button> <button id="resolve">Resolve ticket</button> <button id="reopen">Reopen</button></div>
<div id="messages"></div><textarea rows="3" maxlength="1400" id="reply" placeholder="Write a staff reply" aria-label="Reply"></textarea><button id="send" disabled>Send WhatsApp reply</button> <button class="alt" id="template" disabled>Send template</button>
<dialog id="composer" aria-labelledby="composeLabel"><h2 id="composeLabel">Send template</h2><p id="destination"></p>
<label>Approved by Meta<select id="templates"></select></label><div id="variables"></div>
<label id="photoLabel">Header image · JPG or PNG, up to 5 MB<input type="file" id="picture" accept="image/jpeg,image/png"></label>
<div id="bubble"></div><p id="budget"></p><p id="check" role="status"></p>
<small>One send per template per customer every 24 hours. Request permission in an open conversation only.</small>
<button id="confirmTemplate" disabled>Send now</button> <button class="alt" id="consentDraft">Draft opt-in request</button> <button class="alt" id="closeTemplate">Cancel</button></dialog></section></div>
<section id="sample" hidden><h2>Try the assistant privately</h2><p>Single question test. Nothing goes to WhatsApp.</p><textarea id="query" maxlength="599" placeholder="I own a salon in Gweru. Can I see a demo?" aria-label="Question"></textarea><button id="try">Test reply</button><p id="answer"></p></section></main>
<script nonce="CSPNONCE">
const $=id=>document.getElementById(id), hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const key=sessionStorage.getItem('wa')||hex(crypto.getRandomValues(new Uint8Array(32)));sessionStorage.setItem('wa',key);
let selected='',online=false,rows=[],pending=false;
async function call(op,body='',requestId=''){
 const r=await fetch(location.pathname+'/api',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({op,phone:selected,body,requestId})});
 if(!r.ok){if(r.status===401){online=false;$('stats').hidden=$('board').hidden=$('sample').hidden=$('logout').hidden=true;$('setup').hidden=false}
 const info=await r.json().catch(()=>({}));if(info.error)throw Error(info.error);
 throw Error(r.status===401?'This browser needs approval in Cloudflare.':r.status===409?'Conversation busy, paused, expired or already submitted. Refresh before retrying.':'Request failed. Refresh to check delivery.')}
 return r.json();
}
const on=(id,fn)=>$(id).onclick=async()=>{$('notice').textContent='';try{await fn()}catch(e){$('notice').textContent=e.message}};
let following=false;
function queues(r){
 return {all:true,support:r.ticket&&r.ticket.status!=='Resolved',leads:['review','enquiry','design approved','confirm domain','creating'].includes(r.stage),checkout:r.incomplete,follow:r.follow,review:r.failures||['payment review','awaiting payment'].includes(r.stage),won:r.stage==='verified purchase',low:r.stars&&r.stars<=2};
}
$('queue').onchange=()=>renderList();
function stats(metrics){
 $('stats').hidden=false;
 const ratings=rows.filter(r=>r.stars).map(r=>r.stars);
 const count=k=>rows.filter(r=>queues(r)[k]).length;
 const cards=$('summaryCards');cards.replaceChildren();
 for(const [label,value] of [['Enquiries & demos',count('leads')],['Incomplete',count('checkout')],['Follow up',count('follow')],['Payment or delivery review',count('review')],['Verified purchases',count('won')],['Open tickets',count('support')],['Rating · '+ratings.length+' replies',ratings.length?(ratings.reduce((a,b)=>a+b,0)/ratings.length).toFixed(1)+' / 5':'—']]){
  const tile=document.createElement('div'),strong=document.createElement('strong');strong.textContent=value;tile.append(strong,label);cards.append(tile);
 }
 $('delivery').textContent='7 days · '+[metrics.inbound+' inbound numbers incl. support',metrics.previews+' previews',metrics.approvals+' approvals',metrics.checkouts+' checkout starts',(metrics.buyers??'—')+' verified direct buyers ('+(metrics.adBuyers??'—')+' ad-linked)',(metrics.active??'—')+' currently active paid sites',metrics.adProjects+' current ad projects (all ages)',metrics.attempts+' sends', (metrics.accepted||0)+' accepted', (metrics.delivered||0)+' delivered or read', (metrics.readCount||0)+' read', (metrics.failed||0)+' failed or uncertain', (metrics.seconds??'—')+' s average to prepare a reply'].join(' · ');
}
function renderList(){
 const filter=$('search').value.trim().toLowerCase();
 $('list').replaceChildren();
 for(const r of rows){
  if(!queues(r)[$('queue').value])continue;
  if(![r.sales,r.ref,r.brand,r.topic,'+'+r.phone].some(v=>v?.toLowerCase().includes(filter)))continue;
  const b=document.createElement('button');b.className=selected===r.phone?'':'alt';
  const open=r.state==='human'||(r.ticket&&r.ticket.status!=='Resolved');
  if(open&&!r.answered)b.classList.add('waiting');
  b.textContent=(r.sales?r.sales+'\n':'')+(r.brand?r.brand+' · ':'')+'+'+r.phone+'\n'+
   (open?((r.answered?'Staff replied':'Needs reply')+' · '+r.topic+(r.ref?' · '+r.ref:'')):(r.state+' · '+(r.category||'Enquiry')))+(r.failures?' · Check delivery':'');
  if(r.ticket&&r.ticket.status!=='Resolved')b.textContent=r.ticket.priority+' · '+r.ticket.status+(r.ticket.due*1000<Date.now()?' · OVERDUE':'')+' · '+b.textContent;
  b.onclick=async()=>{if(pending)return;if(selected!==r.phone&&$('reply').value&&!confirm('Discard the current draft?'))return;if(selected!==r.phone)$('reply').value='';selected=r.phone;try{await refresh()}catch(e){$('notice').textContent=e.message}};
  $('list').append(b);
 }
 if(!$('list').children.length)$('list').textContent=rows.length?'No matching conversations':'No conversations yet';
}
$('search').oninput=renderList;
async function refresh(){
 const data=await call('list');
 if(online&&data.rows.some(r=>r.ticket?.priority==='Urgent'&&r.ticket.status!=='Resolved'&&!rows.some(x=>x.ticket?.ref===r.ticket.ref&&x.ticket?.status!=='Resolved')))$('notice').textContent='Urgent payment case. Check the highlighted conversation before requesting payment.';
 document.title=(data.rows.filter(r=>r.ticket&&r.ticket.status!=='Resolved').length||'No')+' open tickets · Websites Zimbabwe';
 online=true;rows=data.rows;stats(data.metrics||{});$('setup').hidden=true;$('board').hidden=$('logout').hidden=$('sample').hidden=false;
 $('mode').textContent=data.mode==='inbound'?'Inbound replies enabled':'Replies off';
 $('summary').textContent=rows.filter(r=>r.state==='human'&&!r.answered).length+' awaiting a staff reply';
 renderList();
 const r=rows.find(x=>x.phone===selected);
 $('follow').hidden=!r?.follow;
 $('insight').textContent=r?[r.stage,r.stars?'Feedback '+r.stars+'/5':'',r.follow?'Review an approved offer. Check the latest messages first.':r.incomplete?'Check consent and payment status before any follow-up.':'',r.stage==='awaiting payment'?'Do not ask them to pay again.':''].filter(Boolean).join(' · '):'';
 $('casePanel').hidden=!r?.ticket;
 if(r?.ticket){
  const t=r.ticket,done=t.status==='Resolved';
  $('caseInfo').textContent=[t.ref,t.topic,t.priority,t.status,t.assigned,done?'':('Review by '+new Date(t.due*1000).toLocaleString())].filter(Boolean).join(' · ');
  $('reopen').hidden=!done;
  for(const k of ['investigate','waiting','resolve'])$(k).hidden=done;
 }
 $('send').disabled=pending||r?.state!=='human'||data.mode!=='inbound'||Date.now()/1000-r?.last_in>=85500;
 $('template').disabled=!r||pending||r.state==='stopped'||data.mode!=='inbound';
 $('take').disabled=r?.state!=='bot';$('resume').disabled=r?.state!=='human';
 if(!r){$('context').textContent='';$('messages').replaceChildren();$('title').textContent='Choose a conversation';return;}
 $('context').textContent=r.state==='human'?[r.ref,r.concept?'Private demo':'',r.topic,Date.now()/1000-r.last_in>=85500?'Free text closed · use an approved template':'AI paused'].filter(Boolean).join(' · '):'';
 $('title').textContent=(r.brand?r.brand+' · ':'')+'+'+selected;const box=$('messages'),phone=selected,history=await call('history');if(phone!==selected)return;
 box.replaceChildren();
 for(const m of history)for(const [v,who] of [[m.input,'Customer'],[m.output,m.source==='staff'?'Team':'Assistant']]){
 if(!v)continue;const a=document.createElement('article'),s=document.createElement('small');if(who!=='Customer')a.className='out';
 s.textContent=who+' · '+new Date(m.ts*1000).toLocaleString()+(who==='Customer'?'':' · '+(m.delivery||m.status)+(m.code?' ('+m.code+')':''));a.textContent=v;a.append(s);box.append(a)}
 box.scrollTop=box.scrollHeight;
}

const modal=$('composer'),pick=$('templates'),file=$('picture'),sendTemplate=$('confirmTemplate');
let catalog,recipient,draftId,picture='',busy=false;
function node(parent,tag,text){
 const n=document.createElement(tag);n.textContent=text;parent.append(n);return n;
}
const money=c=>'$'+(c/100).toFixed(2);
function previewTemplate(){
 const t=catalog.list[pick.value],box=$('bubble');
 box.replaceChildren();sendTemplate.disabled=true;
 if(!t)return;
 const inputs=[...$('variables').querySelectorAll('input')];
 let i=0;
 if(t.image&&picture)node(box,'img','').src=picture;
 for(const f of t.fields){
  const values=new Map(f.keys.map(k=>[k,inputs[i++].value]));
  if(f.text)node(box,f.type==='header'?'strong':f.type==='footer'?'small':'div',f.text.replace(/\{\{(\w+)\}\}/g,(m,k)=>values.get(k)||m));
 }
 for(const b of t.buttons)node(box,'div',b).className='quick';
 const consent=catalog[t.category];
 $('check').textContent=!t.supported?'Unsupported component or category.':!consent?'No current '+t.category.toLowerCase()+' opt-in. Customer must reply '+(t.category==='MARKETING'?'YES WEBSITE OFFERS':'YES WEBSITE UPDATES')+'.':!catalog.cost?'Rate unavailable for this destination.':catalog.spent+catalog.cost>catalog.limit?'Daily limit reached.':'Consent verified · '+t.category.toLowerCase();
 sendTemplate.disabled=busy||!t.supported||!consent||!catalog.cost||catalog.spent+catalog.cost>catalog.limit||inputs.some(x=>!x.value.trim())||(t.image&&!picture);
}
function changeTemplate(){
 picture='';file.value='';$('variables').replaceChildren();
 const t=catalog.list[pick.value];$('photoLabel').hidden=!t?.image;
 for(const f of t?.fields||[])for(const k of f.keys){
  const label=node($('variables'),'label',f.type+' · '+k);
  const input=node(label,'input','');input.maxLength=240;input.oninput=previewTemplate;
 }
 previewTemplate();
}
pick.onchange=changeTemplate;
file.onchange=()=>{
 const img=file.files[0];picture='';previewTemplate();
 if(!img)return;
 if(!['image/png','image/jpeg'].includes(img.type)||img.size>5000000){$('check').textContent='Select a JPG or PNG up to 5 MB.';file.value='';return}
 const reader=new FileReader();
 reader.onload=()=>{if(file.files[0]===img){picture=reader.result;previewTemplate()}};
 reader.readAsDataURL(img);
};
on('follow',()=>compose(true));
on('template',()=>compose(false));
async function compose(follow){
 if(pending||!selected)return;
 following=follow;recipient=selected;draftId=crypto.randomUUID();
 $('template').disabled=true;
 try{
  catalog=await call('catalog');
  if(following)catalog.list=catalog.list.filter(t=>t.category==='MARKETING'&&t.supported);
  if(selected!==recipient)return;
  $('destination').textContent=$('title').textContent;
  $('budget').textContent='Reserve '+money(catalog.cost)+' per attempt · '+money(Math.max(0,catalog.limit-catalog.spent))+' of '+money(catalog.limit)+' left today (Harare). Meta charges may differ.';
  pick.replaceChildren();
  catalog.list.forEach((t,i)=>node(pick,'option',t.name+' · '+t.lang+' · '+t.category+(t.supported?'':' · unsupported')).value=i);
  $('check').textContent=catalog.list.length?'':'No approved templates found.';
  changeTemplate();modal.showModal();
 }finally{$('template').disabled=false}
}
modal.oncancel=e=>{if(busy)e.preventDefault()};
$('closeTemplate').onclick=()=>modal.close();
$('consentDraft').onclick=()=>{
 if(selected!==recipient||busy||$('reply').value&&!confirm('Replace your draft?'))return;
 $('reply').value='May Websites Zimbabwe send you WhatsApp messages for the next 30 days? Reply YES WEBSITE OFFERS for demos and offers, YES WEBSITE UPDATES for service updates, or send both separately. Reply STOP anytime.';
 modal.close();$('reply').focus();
};
sendTemplate.onclick=async()=>{
 if(busy||pending||selected!==recipient||sendTemplate.disabled)return;
 const template=catalog.list[pick.value];
 if(!confirm('Send '+template.name+' to +'+recipient+' now? Reserve '+money(catalog.cost)+' from today’s budget.'))return;
 busy=pending=true;sendTemplate.disabled=true;
 for(const el of modal.querySelectorAll('button,select,input'))el.disabled=true;
 try{
  const r=await call('manual',{template,follow:following,values:[...$('variables').querySelectorAll('input')].map(x=>x.value),image:picture,cost:catalog.cost},draftId);
  $('notice').textContent=r.status==='accepted'?'Accepted by Meta. Check delivery below.':r.status==='failed'?'Meta rejected this message. Check the error below.':'Delivery uncertain. Check history before taking further action.';
 }catch(e){$('notice').textContent=e.message}
 finally{
  busy=pending=false;modal.close();picture='';
  for(const el of modal.querySelectorAll('button,select,input'))el.disabled=false;
  await refresh().catch(()=>{});
 }
};

on('connect',refresh);on('refresh',refresh);on('copy',()=>navigator.clipboard.writeText($('sql').value));
on('logout',async()=>{await call('revoke');sessionStorage.removeItem('wa');location.reload()});
for(const [id,status] of Object.entries({investigate:'Investigating',waiting:'Waiting for customer',resolve:'Resolved',reopen:'Open'})){
 on(id,async()=>{
  const t=rows.find(r=>r.phone===selected)?.ticket;
  if(!t||pending||status==='Resolved'&&!confirm('Have you checked the issue and replied to the customer? Resolving releases any WhatsApp payment hold.'))return;
  await call('case',{ref:t.ref,updated:t.updated,status});await refresh();
 });
}
on('take',async()=>{await call('human');await refresh()});on('resume',async()=>{if(pending||!confirm('Resume automatic replies? Any open ticket stays open.'))return;await call('bot');await refresh()});
on('send',async()=>{if(pending||!$('reply').value.trim())return;pending=true;$('send').disabled=true;
 try{await call('send',$('reply').value,crypto.randomUUID());$('reply').value=''}finally{pending=false;await refresh()}});
on('try',async()=>{$('answer').textContent='Working…';const r=await call('sample',$('query').value);$('answer').textContent=r.output+'\n\n'+r.model});
crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)).then(h=>{$('sql').value="INSERT OR REPLACE INTO staff (digest,expires) VALUES ('"+hex(h)+"',unixepoch()+28800);"});
refresh().catch(()=>{});setInterval(()=>{if(online&&!document.hidden&&!pending&&!$('reply').value)refresh().catch(e=>$('notice').textContent=e.message)},15000);
</script></html>`;



// Manual staff sends only. The account-wide ledger lives in turns. Integer USD cents.
// A reservation survives provider errors and ambiguous responses. Never retry automatically.
const spentSQL="COALESCE((SELECT SUM(CAST(substr(kind,5) AS INTEGER)) FROM turns WHERE source='staff' AND kind LIKE 'tpl:%' AND ts>=unixepoch('now','+2 hours','start of day','-2 hours')),0)";
const budgetSQL="(SELECT value FROM control WHERE key='manual_budget')";
const consentSQL=`EXISTS(SELECT 1 FROM turns g WHERE g.phone=chats.phone AND g.source='customer'
 AND g.model=? AND g.ts>unixepoch()-2592000 AND g.status IN ('accepted','review','sending')
 AND NOT EXISTS(SELECT 1 FROM turns x WHERE x.phone=g.phone AND x.model='withdraw' AND (x.seq>=g.seq OR x.ts>=g.ts)))`;
function describeTemplate(t){
 const parts=t.components||[], head=parts.find(x=>x.type==='HEADER'), buttons=parts.find(x=>x.type==='BUTTONS')?.buttons||[];
 const image=head?.format==='IMAGE';
 let supported=['MARKETING','UTILITY'].includes(t.category)&&parts.some(x=>x.type==='BODY')&&
  parts.every(x=>['BODY','HEADER','FOOTER','BUTTONS'].includes(x.type))&&(!head||image||head.format==='TEXT')&&buttons.every(b=>b.type==='QUICK_REPLY'||b.type==='PHONE_NUMBER'||b.type==='URL'&&b.url&&!b.url.includes('{{'));
 const fields=parts.filter(x=>['HEADER','BODY','FOOTER'].includes(x.type)).map(x=>{
  const text=x.text||'',keys=[...new Set(Array.from(text.matchAll(/\{\{(\w+)\}\}/g),m=>m[1]))];
  if(text.replace(/\{\{\w+\}\}/g,'').includes('{{')||x.type==='FOOTER'&&keys.length)supported=false;
  if(t.parameter_format!=='NAMED'){
   keys.sort((a,b)=>Number(a)-Number(b));
   if(keys.some((k,i)=>k!==String(i+1)))supported=false;
  }
  return {type:x.type.toLowerCase(),text,keys};
 });
 return {id:t.id,name:t.name,lang:t.language,category:t.category,named:t.parameter_format==='NAMED',image,fields,buttonTypes:buttons.map(b=>b.type),buttons:buttons.map(b=>b.text),supported};
}
export async function approved(e){
 if(!e.PHONE_ID||!e.WABA_ID)throw Error('Inactive');
 const templates=[];
 let cursor='';
 for(let page=0;page<16;page++){
  const data=await meta(e,e.WABA_ID+'/message_templates?status=APPROVED&fields=id,name,status,language,category,components,parameter_format&limit=100'+cursor);
  if(!Array.isArray(data.data))throw Error('Catalogue unavailable');
  for(const item of data.data)if(item.status==='APPROVED')templates.push(describeTemplate(item));
  if(!data.paging?.next)return templates;
  if(!data.paging.cursors?.after)break;
  cursor='&after='+encodeURIComponent(data.paging.cursors.after);
 }
 throw Error('Incomplete catalogue');
}
async function upload(e,image){
 const match=/^data:image\/(png|jpeg);base64,/.exec(image);
 if(!match||image.length>7000000)throw Error('image');
 const bytes=Uint8Array.from(atob(image.slice(match[0].length)),c=>c.charCodeAt(0));
 const signature=match[1]==='png'?[137,80,78,71,13,10,26,10]:[255,216,255];
 if(bytes.length>5000000||signature.some((n,i)=>bytes[i]!==n))throw Error('invalid');
 const form=new FormData();
 form.set('messaging_product','whatsapp');
 form.set('file',new Blob([bytes],{type:'image/'+match[1]}),'header.'+match[1]);
 const r=await fetch(graph+e.PHONE_ID+'/media',{method:'POST',headers:{Authorization:'Bearer '+e.WHATSAPP_ACCESS_TOKEN},body:form,redirect:'manual',signal:AbortSignal.timeout(18000)});
 const id=(await r.json()).id;
 if(!r.ok||!/^\d+$/.test(id))throw Error('upload');
 return id;
}
async function manual(e,op,phone,body,requestId,hash){
 const fail=(error,status=409)=>json({error},status);
 if(await mode(e)!=='inbound')return fail('Messaging is paused.');
 const row=await sql(e,`SELECT state,${budgetSQL} config,${spentSQL} spent,${consentSQL} marketing,${consentSQL} utility FROM chats WHERE phone=?`,'grant:MARKETING','grant:UTILITY',phone).first();
 if(!row||row.state==='stopped')return fail('No active conversation or customer opted out.');
 const config=JSON.parse(row.config||'{}');
 const limit=Number.isSafeInteger(config.limit)&&config.limit>0?config.limit:0;
 const cost=/^263\d{9}$/.test(phone)&&Number.isSafeInteger(config.zw)&&config.zw>0?config.zw:0;
 const list=await approved(e);
 if(op==='catalog')return json({list,limit,cost,spent:row.spent,MARKETING:!!row.marketing,UTILITY:!!row.utility});
 const t=list.find(x=>x.id===body?.template?.id);
 if(!t?.supported||JSON.stringify(t)!==JSON.stringify(body.template))return fail('Approval or template content changed. Reopen the catalogue.');
 if(!cost||cost!==body.cost||!row[t.category.toLowerCase()]||row.spent+cost>limit)return fail('Consent, rate or budget check failed.');
 if(!/^[a-f0-9-]{36}$/.test(requestId)||!Array.isArray(body.values))return fail('Invalid request.',400);
 let index=0;
 const components=[],lines=[];
 for(const field of t.fields){
  const map=new Map(),parameters=[];
  for(const key of field.keys){
   const text=body.values[index++];
   if(typeof text!=='string'||!text.trim()||text.length>240||/[\x00-\x1f]| {4}/.test(text))return fail('Check each variable.',400);
   map.set(key,text);parameters.push({type:'text',text,...(t.named?{parameter_name:key}:{})});
  }
  if(parameters.length)components.push({type:field.type,parameters});
  lines.push(field.text.replace(/\{\{(\w+)\}\}/g,(_,k)=>map.get(k)));
 }
 if(index!==body.values.length)return fail('Unexpected values.',400);
 if(t.image){
  let id;
  try{id=await upload(e,body.image)}catch{return fail('Image upload failed. Use a JPG or PNG up to 5 MB.',400)}
  components.unshift({type:'header',parameters:[{type:'image',image:{id}}]});
  lines.unshift('[Image]');
 }
 t.buttons.forEach((text,i)=>{
  if(t.buttonTypes[i]!=='QUICK_REPLY')return;
  const action=/^view my demo$/i.test(text.trim())?'demo':/^talk to lenni$/i.test(text.trim())?'lenni':isStop(text)?'stop':'reply';
  components.push({type:'button',sub_type:'quick_reply',index:String(i),parameters:[{type:'payload',payload:'wcz:'+action+':'+requestId}]});
 });
 const output=lines.concat(t.buttons).filter(Boolean).join('\n');
 const model='manual:'+t.name;
 const mid='template:'+requestId;
 // One SQLite statement validates the current consent, session, pause, duplicate guard and remaining funds.
 const claim=await sql(e,`INSERT OR IGNORE INTO turns(mid,phone,ts,input,kind,output,source,status,finish,model)
 SELECT ?,phone,unixepoch(),'',?,?,'staff','sending',unixepoch(),? FROM chats
 WHERE phone=? AND state!='stopped' AND until_at<unixepoch() AND ${consentSQL}
 ${body.follow?`AND state='bot' AND NOT EXISTS(SELECT 1 FROM turns t WHERE t.phone=chats.phone AND t.source='staff' AND t.kind LIKE 'tpl:%' AND t.ts>unixepoch()-86400)
 AND NOT EXISTS(SELECT 1 FROM control WHERE key='case:'||chats.phone AND json_extract(value,'$.status')!='Resolved')`:''}
 AND EXISTS(SELECT 1 FROM staff WHERE digest=? AND expires>unixepoch())
 AND EXISTS(SELECT 1 FROM control WHERE key='mode' AND value='inbound')
 AND ${budgetSQL}=? AND ${spentSQL}+?<=?
 AND NOT EXISTS(SELECT 1 FROM turns WHERE phone=? AND (status IN ('queued','sending') OR (model=? AND ts>unixepoch()-86400)))`,
 mid,'tpl:'+cost,output,model,phone,'grant:'+t.category,hash,row.config,cost,limit,phone,model).run();
 if(!claim.meta.changes)return fail('Blocked. Check consent, daily limit and recent sends. Each template can be sent once per customer in 24 hours.');
 let result;
 try{
  result=await meta(e,e.PHONE_ID+'/messages',{messaging_product:'whatsapp',to:phone,type:'template',template:{name:t.name,language:{code:t.lang},components}});
 }catch{}
 const id=result?.messages?.[0]?.id;
 const status=id?'accepted':result?.error?'failed':'review';
 await sql(e,'UPDATE turns SET status=?,graph_id=?,error=?,finish=unixepoch() WHERE mid=?',status,id||null,id?null:String(result?.error||'uncertain'),mid).run();
 return json({status});
}

