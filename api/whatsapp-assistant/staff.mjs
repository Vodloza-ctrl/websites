import {drain,mode,sql,schedule} from './store.mjs';
import {respond,redact,loadBrief} from './sales.mjs';
import {origin} from './meta.mjs';
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export async function staff(req,e,ctx){
 const auth=req.headers.get('Authorization')||'';
 if(!/^Bearer [a-f0-9]{64}$/.test(auth)||req.method!=='POST'||req.headers.get('Origin')!==origin)return json({},401);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(auth.slice(7)))),x=>x.toString(16).padStart(2,'0')).join('');
 if(!await sql(e,'SELECT 1 FROM staff WHERE digest=? AND expires>unixepoch()',hash).first())return json({},401);
 if(+req.headers.get('Content-Length')>8192)return json({},413);
 const {op,phone,body,requestId}=await req.json();
 if(op==='list'){
  const {results}=await sql(e,`SELECT phone,last_in,category,brand,lang,state,step,
   (SELECT count(*) FROM turns t LEFT JOIN receipts r ON t.graph_id=r.graph_id WHERE t.phone=chats.phone AND (t.status='review' OR r.status='failed')) failures,
   (SELECT t.source='staff' AND t.status='accepted' AND COALESCE(r.status,'')!='failed' FROM turns t LEFT JOIN receipts r ON t.graph_id=r.graph_id WHERE t.phone=chats.phone ORDER BY t.seq DESC LIMIT 1) answered
   FROM chats ORDER BY (state='human') DESC,last_in DESC LIMIT 150`).all();
  const rows=results.map(({step,...row})=>{
   if(row.state!=='human')return row;
   const {brief}=loadBrief({step});
   return {...row,ref:brief.ref||'',topic:brief.topic||'Support',concept:!!brief.concept};
  });
  return json({rows,mode:await mode(e)});
 }
 if(op==='revoke'){await sql(e,'DELETE FROM staff WHERE digest=?',hash).run();return json({ok:true})}
 if(op==='sample' && typeof body==='string' && body.trim() && body.length<600){
  const r=await respond(e,{lang:'en',category:'',state:'bot',step:'',brand:''},{kind:'text',input:redact(body)},[]);
  return json({output:r.output,model:r.model});
 }
 if(!/^[1-9]\d{7,14}$/.test(phone))return json({},400);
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
 return new Response(page.replaceAll('CSPNONCE',nonce),{headers:{'Content-Type':'text/html;charset=UTF-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});
}
const page=String.raw`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Websites Zimbabwe · WhatsApp inbox</title>
<style nonce="CSPNONCE">
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui;color:#122e2a;background:#f3f6f3}header{background:#0a3731;color:white;padding:18px 5%;display:flex;align-items:center;gap:18px;flex-wrap:wrap}header b{flex:1}header span{font-size:13px}main{margin:32px auto;width:min(1100px,92%)}section,aside{background:white;padding:22px;border-radius:16px;border:1px solid #d6e1db}h1{font-size:26px;margin:0 0 8px}h2{font-size:18px;margin:0 0 14px}
button,input,textarea{font:inherit;padding:10px 14px;border-radius:9px;border:1px solid #baccc1;max-width:100%}textarea{width:100%;resize:vertical}button{cursor:pointer;color:white;background:#13654e;border:0;margin:3px 0}button:disabled{opacity:.5;cursor:default}button.alt{background:#e2f1e9;color:#0f4333}#setup{max-width:640px;margin:auto}#sql{font:14px/1.6 monospace;background:#eef5f0}#board{display:grid;grid-template-columns:310px 1fr;gap:16px}#list{max-height:64vh;overflow:auto}#list button{display:block;width:100%;text-align:left;white-space:pre-wrap;font-size:14px}#messages{height:46vh;overflow:auto;background:#f5f8f6;border-radius:10px;padding:14px;margin:14px 0}article{background:white;border:1px solid #dfebe2;white-space:pre-wrap;overflow-wrap:anywhere;width:fit-content;max-width:86%;padding:10px 14px;border-radius:12px;margin:8px 0}article.out{margin-left:auto;background:#d4f5e3}small{display:block;color:#46665b;font-size:12px}#notice{font-weight:600;color:#934004}#sample{margin-top:16px}#answer{white-space:pre-wrap;overflow-wrap:anywhere}[hidden]{display:none!important}@media(max-width:760px){#board{grid-template-columns:1fr}#list{max-height:20vh}main{margin:16px auto}section,aside{padding:15px}}
#search{width:100%;margin:8px 0}#list button{overflow-wrap:anywhere}#board>*{min-width:0}#context{color:#315449;margin:0 0 8px}#title{overflow-wrap:anywhere}#list .waiting{border-left:4px solid #d98b21}
</style>
<header><b>Websites Zimbabwe &nbsp; / &nbsp; WhatsApp</b><span id="mode">Staff inbox</span><button class="alt" id="logout" hidden>Disconnect</button></header>
<main><p id="notice" role="status"></p>
<section id="setup"><h1>Connect this browser</h1><p>Authorise your own session for 8 hours. In Cloudflare, open D1 → websites-whatsapp-assistant → Console. Run the statement below, then select Connect.</p><textarea id="sql" readonly rows="5" aria-label="Pairing statement"></textarea>
<p>Only run a statement generated here on your own device. It grants access to client conversations and replies. Closing the tab removes the local key.</p>
<button id="copy" class="alt">Copy statement</button> <button id="connect">Connect</button></section>
<div id="board" hidden><aside><h2>Conversations</h2><div id="summary" role="status"></div><input type="search" id="search" aria-label="Search inbox" placeholder="Reference, business or phone"><button class="alt" id="refresh">Refresh</button><div id="list"></div></aside>
<section><h2 id="title">Choose a conversation</h2><p id="context"></p><button id="take" class="alt" disabled>Take over</button> <button id="resume" class="alt" disabled>Resolve and resume AI</button>
<div id="messages"></div><textarea rows="3" maxlength="1400" id="reply" placeholder="Write a staff reply" aria-label="Reply"></textarea><button id="send" disabled>Send WhatsApp reply</button></section></div>
<section id="sample" hidden><h2>Try the assistant privately</h2><p>Single question test. Nothing goes to WhatsApp.</p><textarea id="query" maxlength="599" placeholder="I own a salon in Gweru. Can I see a demo?" aria-label="Question"></textarea><button id="try">Test reply</button><p id="answer"></p></section></main>
<script nonce="CSPNONCE">
const $=id=>document.getElementById(id), hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const key=sessionStorage.getItem('wa')||hex(crypto.getRandomValues(new Uint8Array(32)));sessionStorage.setItem('wa',key);
let selected='',online=false,rows=[],pending=false;
async function call(op,body='',requestId=''){
 const r=await fetch(location.pathname+'/api',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({op,phone:selected,body,requestId})});
 if(!r.ok){if(r.status===401){online=false;$('board').hidden=$('sample').hidden=$('logout').hidden=true;$('setup').hidden=false}
 throw Error(r.status===401?'This browser needs approval in Cloudflare.':r.status===409?'Conversation busy, paused, expired or already submitted. Refresh before retrying.':'Request failed. Refresh to check delivery.')}
 return r.json();
}
const on=(id,fn)=>$(id).onclick=async()=>{$('notice').textContent='';try{await fn()}catch(e){$('notice').textContent=e.message}};
function renderList(){
 const filter=$('search').value.trim().toLowerCase();
 $('list').replaceChildren();
 for(const r of rows){
  if(![r.ref,r.brand,r.topic,'+'+r.phone].some(v=>v?.toLowerCase().includes(filter)))continue;
  const b=document.createElement('button');b.className=selected===r.phone?'':'alt';
  const open=r.state==='human';
  if(open&&!r.answered)b.classList.add('waiting');
  b.textContent=(r.brand?r.brand+' · ':'')+'+'+r.phone+'\n'+
   (open?((r.answered?'Staff replied':'Needs reply')+' · '+r.topic+(r.ref?' · '+r.ref:'')):(r.state+' · '+(r.category||'Enquiry')))+(r.failures?' · Check delivery':'');
  b.onclick=async()=>{if(pending)return;if(selected!==r.phone&&$('reply').value&&!confirm('Discard the current draft?'))return;if(selected!==r.phone)$('reply').value='';selected=r.phone;try{await refresh()}catch(e){$('notice').textContent=e.message}};
  $('list').append(b);
 }
 if(!$('list').children.length)$('list').textContent=rows.length?'No matching conversations':'No conversations yet';
}
$('search').oninput=renderList;
async function refresh(){
 const data=await call('list');online=true;rows=data.rows;$('setup').hidden=true;$('board').hidden=$('logout').hidden=$('sample').hidden=false;
 $('mode').textContent=data.mode==='inbound'?'Inbound replies enabled':'Replies off';
 $('summary').textContent=rows.filter(r=>r.state==='human'&&!r.answered).length+' awaiting a staff reply';
 renderList();
 const r=rows.find(x=>x.phone===selected);
 $('send').disabled=pending||r?.state!=='human'||data.mode!=='inbound'||Date.now()/1000-r?.last_in>=85500;
 $('take').disabled=r?.state!=='bot';$('resume').disabled=r?.state!=='human';
 if(!r){$('context').textContent='';$('messages').replaceChildren();$('title').textContent='Choose a conversation';return;}
 $('context').textContent=r.state==='human'?[r.ref,r.concept?'Private demo':'',r.topic,Date.now()/1000-r.last_in>=85500?'Wait for a new customer message':'AI paused'].filter(Boolean).join(' · '):'';
 $('title').textContent=(r.brand?r.brand+' · ':'')+'+'+selected;const box=$('messages'),phone=selected,history=await call('history');if(phone!==selected)return;
 box.replaceChildren();
 for(const m of history)for(const [v,who] of [[m.input,'Customer'],[m.output,m.source==='staff'?'Team':'Assistant']]){
 if(!v)continue;const a=document.createElement('article'),s=document.createElement('small');if(who!=='Customer')a.className='out';
 s.textContent=who+' · '+new Date(m.ts*1000).toLocaleString()+(who==='Customer'?'':' · '+(m.delivery||m.status)+(m.code?' ('+m.code+')':''));a.textContent=v;a.append(s);box.append(a)}
 box.scrollTop=box.scrollHeight;
}
on('connect',refresh);on('refresh',refresh);on('copy',()=>navigator.clipboard.writeText($('sql').value));
on('logout',async()=>{await call('revoke');sessionStorage.removeItem('wa');location.reload()});
on('take',async()=>{await call('human');await refresh()});on('resume',async()=>{if(pending||!confirm('Close the request and let the assistant answer future messages?'))return;await call('bot');await refresh()});
on('send',async()=>{if(pending||!$('reply').value.trim())return;pending=true;$('send').disabled=true;
 try{await call('send',$('reply').value,crypto.randomUUID());$('reply').value=''}finally{pending=false;await refresh()}});
on('try',async()=>{$('answer').textContent='Working…';const r=await call('sample',$('query').value);$('answer').textContent=r.output+'\n\n'+r.model});
crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)).then(h=>{$('sql').value="INSERT OR REPLACE INTO staff (digest,expires) VALUES ('"+hex(h)+"',unixepoch()+28800);"});
refresh().catch(()=>{});setInterval(()=>{if(online&&!document.hidden&&!pending&&!$('reply').value)refresh().catch(e=>$('notice').textContent=e.message)},15000);
</script></html>`;


