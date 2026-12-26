export const origin='https://api.websites.co.zw', path='/webhooks/whatsapp';
export const graph='https://graph.facebook.com/v24.0/';
export const model='@cf/meta/llama-3.1-8b-instruct-fast';
export async function meta(e,endpoint,payload,token=e.WHATSAPP_ACCESS_TOKEN,signal=AbortSignal.timeout(10000)) {
  const r=await fetch(graph+endpoint,{method:payload?'POST':'GET',redirect:'manual',
    signal,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:payload?JSON.stringify(payload):undefined});
  const result=await r.json();
  if(!r.ok||result.error) return {error:Number(result.error?.code)||r.status,sub:Number(result.error?.error_subcode)||0,
    reason:String(result.error?.message||'').replace(/\d{6,}|[\w-]{36,}/g,'[redacted]').slice(0,210)};
  return result;
}
// A job can only be requested by the operator through D1. No credentials, IDs, or callback paths in output.
export async function probe(e) {
 const db=e.DB;
 const task=await db.prepare("UPDATE control SET value='running' WHERE key='probe' AND value='pending' RETURNING key").first();
 if(!task)return;
 const status={at:new Date().toISOString()};
 try {
  const target=await discover(e,status);
  const phone=target?.phone||{};
  status.phone=!target?null:phone.error?phone:{status:phone.status,verified:phone.code_verification_status,platform:phone.platform_type,canSend:phone.health_status?.can_send_message,quality:phone.quality_rating,number:phone.display_phone_number,entities:phone.health_status?.entities?.map(x=>({type:x.entity_type,canSend:x.can_send_message,errors:x.errors?.map(y=>({code:y.error_code,description:y.error_description?.slice(0,240),solution:y.possible_solution?.slice(0,240)}))}))};
  const app=await meta(e,'app?fields=id,name');status.appName=app.name;
  if(app.error)status.app=app;
  else if(/^\d+$/.test(app.id)){
    if(target?.account||e.WABA_ID){
     const linked=await meta(e,(target?.account||e.WABA_ID)+'/subscribed_apps');
     status.link=linked.error?linked:!!linked.data?.some(row=>row.whatsapp_business_api_data?.id===app.id||row.id===app.id);
    }
    const subs=await meta(e,app.id+'/subscriptions',null,app.id+'|'+e.META_APP_SECRET);
    if(subs.error)status.subscription=subs;
    else {
      const wa=(subs.data||[]).find(s=>s.object==='whatsapp_business_account');
      status.subscription=wa?{active:wa.active,host:new URL(wa.callback_url).hostname,exact:wa.callback_url===origin+path,messages:wa.fields?.some(x=>x.name==='messages'||x==='messages')}:null;
    }
  }
 } catch {status.network='unconfirmed'}
 try {
  const r=await e.AI.run(model,{messages:[{role:'user',content:'Say hello in one word.'}],max_tokens:12});
  status.ai=!!r.response;
 }catch{status.ai=false}
 await db.prepare("UPDATE control SET value=? WHERE key='probe'").bind(JSON.stringify(status)).run();
}


const fields='?fields=display_phone_number,status,code_verification_status,platform_type,health_status,quality_rating';
const digits=s=>s?.replace(/\D/g,'');
const entity=(p,type)=>p?.health_status?.entities?.find(x=>x.entity_type===type)?.id;
export async function discover(e,status) {
 if(!/^\d{6,25}$/.test(e.LOOKUP_ID)||!/^\d{6,25}$/.test(e.WABA_ID))return null;
 const [who,scopes,account,basic,list]=await Promise.all([
  'me?fields=id,name','me/permissions',e.WABA_ID+'?fields=id,name',
  e.LOOKUP_ID+'?fields=id,display_phone_number',e.WABA_ID+'/phone_numbers'
 ].map(path=>meta(e,path)));
 status.user=who.error?who:{systemId:who.id,expectedId:who.id===e.SYSTEM_USER_ID,expectedName:who.name==='WebsitesZimbabweAutomation'};
 status.scopes=scopes.error?scopes:scopes.data?.filter(x=>/^(whatsapp_business_management|whatsapp_business_messaging|business_management)$/.test(x.permission));
 status.account=account.error?account:{name:account.name};
 status.directory=list.error?list:{count:list.data?.length,match:list.data?.some(p=>p.id===e.LOOKUP_ID && digits(p.display_phone_number)===e.TARGET_NUMBER),more:!!list.paging?.next};
 if(basic.error){status.basic=basic;return null}
 if(basic.id!==e.LOOKUP_ID||digits(basic.display_phone_number)!==e.TARGET_NUMBER){status.basic='number mismatch';return null}
 status.basic='exact';
 let phone=await meta(e,e.LOOKUP_ID+fields);
 if(phone.error){
  status.detailError=phone;
  phone=await meta(e,e.LOOKUP_ID+'?fields=id,display_phone_number,status,code_verification_status,platform_type');
 }
 if(phone.error){status.platformError=phone;return null}
 if(phone.id!==e.LOOKUP_ID||digits(phone.display_phone_number)!==e.TARGET_NUMBER)return null;
 const parent=entity(phone,'WABA');
 if(parent && parent!==e.WABA_ID){status.parent='different account';return null}
 if(!parent&&!status.directory?.match){status.parent='unconfirmed';return null}
 return {phone,account:e.WABA_ID};
}


// Isolated Graph reads only. No writes to routing, credentials or active phone.
export async function candidateProbe(env){
 const db=env.DB;
 const task=await db.prepare("UPDATE control SET value='running' WHERE key='candidate_probe' AND value='pending' RETURNING key").first();
 if(!task)return;
 const report={at:new Date().toISOString()};
 try{
  const token=env.WHATSAPP_CANDIDATE_TOKEN?.trim();
  if(!token)throw Error('absent');
  const e={...env,WHATSAPP_ACCESS_TOKEN:token};
  const [app,old]=await Promise.all([meta(e,'app?fields=id,name'),meta(env,'app?fields=id')]);
  if(app.error)report.tokenError=app;
  else if(/^\d+$/.test(app.id)){
   report.app=app.name;
   report.appId=app.id;
   report.sameApp=old.id===app.id;
   const info=await discover(e,report);
   if(info?.phone){
    const p=info.phone;
    report.phone={id:p.id,status:p.status,verification:p.code_verification_status,platform:p.platform_type,quality:p.quality_rating,send:p.health_status?.can_send_message,
     entities:p.health_status?.entities?.map(x=>({type:x.entity_type,send:x.can_send_message,codes:(x.errors||[]).map(y=>y.error_code)}))};
   }
   const links=await meta(e,e.WABA_ID+'/subscribed_apps');
   if(links.error)report.linkError=links;
   else{
    const rows=links.data||[];
    const current=rows.find(r=>(r.whatsapp_business_api_data?.id||r.id)===app.id);
    report.linked=!!current;
    report.routed=current?.override_callback_uri===origin+path+'/websites';
    report.otherApps=rows.filter(r=>r!==current).length;
    report.override=current?.override_callback_uri?new URL(current.override_callback_uri).hostname:null;
   }
   const secret=report.sameApp?env.META_APP_SECRET:env.META_CANDIDATE_APP_SECRET;
   report.hasMatchingSecret=!!secret;
   const subs=await meta(e,app.id+'/subscriptions',null,secret?app.id+'|'+secret:token);
   if(subs.error)report.subscriptionError=subs;
   else{
    const sub=subs.data?.find(r=>r.object==='whatsapp_business_account');
    report.callback=sub?{host:new URL(sub.callback_url).hostname,active:sub.active,messages:sub.fields?.some(x=>(x.name||x)==='messages'),exact:sub.callback_url===origin+path}:null;
   }
  }
 }catch{report.incomplete=true}
 await db.prepare("UPDATE control SET value=? WHERE key='candidate_probe'").bind(JSON.stringify(report)).run();
}

export function eligible(e,r) {
 return r.appId===e.META_TARGET_APP && r.hasMatchingSecret && r.sameApp===false &&
  r.user?.expectedName && r.phone?.id===e.LOOKUP_ID && r.phone.status==='CONNECTED' &&
  r.phone.verification==='VERIFIED' && r.phone.platform==='CLOUD_API' &&
  r.phone.send!=='BLOCKED' && r.directory?.match && r.directory.count===1 && !r.directory.more &&
  r.basic==='exact' && r.linked && r.otherApps===0 && !r.override && r.callback?.active &&
  r.callback.messages && r.callback.host==='yasibo.app.n8n.cloud' &&
  ['whatsapp_business_management','whatsapp_business_messaging'].every(p=>r.scopes?.some(x=>x.permission===p&&x.status==='granted'));
}
// Only a short-lived, single-use D1 operator command can initiate this change.
// The app's default URL and workflow are untouched. No HTTP input supplies any parameter.
export async function switchRoute(e){
 const db=e.DB;
 const job=await db.prepare("DELETE FROM control WHERE key='cutover_once' RETURNING value").first();
 if(!job)return;
 const mark=v=>db.prepare("INSERT OR REPLACE INTO control VALUES('cutover_result',?)").bind(JSON.stringify(v)).run();
 const op=JSON.parse(job.value);
 const ttl=op.deadline-Date.now()/1000;
 if(!(ttl>0&&ttl<=300)||op.phone!==e.LOOKUP_ID||op.app!==e.META_TARGET_APP||op.account!==e.WABA_ID)return mark('expired or different target');
 await db.prepare("INSERT OR REPLACE INTO control VALUES('candidate_probe','pending')").run();
 await candidateProbe(e);
 const r=JSON.parse((await db.prepare("SELECT value FROM control WHERE key='candidate_probe'").first()).value);
 if(!eligible(e,r)||!e.WHATSAPP_VERIFY_TOKEN||e.WHATSAPP_VERIFY_TOKEN.length<32)return mark('blocked by preflight');
 const matched={number:e.TARGET_NUMBER,id:e.LOOKUP_ID,app:e.META_TARGET_APP,account:e.WABA_ID,since:Math.floor(Date.now()/1000)};
 await db.prepare("INSERT OR REPLACE INTO control VALUES('matched_phone',?)").bind(JSON.stringify(matched)).run();
 await mark('requesting');
 let result;
 try{
  result=await meta(e,e.WABA_ID+'/subscribed_apps',{override_callback_uri:origin+path+'/websites',verify_token:e.WHATSAPP_VERIFY_TOKEN},e.WHATSAPP_CANDIDATE_TOKEN.trim());
 }catch{return mark('check status before retrying')}
 if(!result.success)return mark({error:result.error,sub:result.sub});
 await db.batch([db.prepare("UPDATE control SET value='inbound' WHERE key='mode' AND value='off'"),
  db.prepare("INSERT OR REPLACE INTO control VALUES('cutover_result','success')"),
  db.prepare("INSERT OR REPLACE INTO control VALUES('candidate_probe','pending')")]);
 await candidateProbe(e);
}

// Operator-requested template review. Only one submission, read back before use.
const updateName='website_order_status_v2';
const dashboard='https://www.websites.co.zw/dashboard/customer.html';
const templateText='Your website order with Websites Zimbabwe has changed status.\nWebsite: {{1}}\nOrder status: {{2}}\nYour payment receipt and domain registration status are available in your account. Reply STOP to stop order notifications.';
export async function updateTemplate(e,submit=false){
 const list=await meta(e,e.WABA_ID+'/message_templates?name='+updateName+'&fields=name,status,category,language,components&limit=25');
 if(list.error)return {status:'lookup_error',code:list.error,sub:list.sub};
 const item=list.data?.find(t=>t.name===updateName&&t.language==='en_US');
 if(item){
  const ok=item.category==='UTILITY'&&item.components?.find(c=>c.type==='BODY')?.text===templateText;
  return {status:ok?item.status:'mismatch',category:item.category,review:item.status};
 }
 if(!submit)return {status:'missing'};
 const result=await meta(e,e.WABA_ID+'/message_templates',{name:updateName,language:'en_US',category:'UTILITY',
  components:[{type:'BODY',text:templateText,example:{body_text:[['Bloom Studio','Payment received: USD 30.00 for Annual website plan. Reference WCZ-35627.']]}}]});
 return result.error?{status:'submit_error',code:result.error,sub:result.sub}:{status:result.status||'PENDING'};
}
export async function sendUpdate(e,phone,title,detail,inWindow){
 const payload={messaging_product:'whatsapp',to:phone};
 if(inWindow){
  payload.type='text';
  payload.text={preview_url:false,body:title+' — '+detail+'\nPayment history and receipts: '+dashboard+'\nReply STOP to opt out.'};
 }else{
  const state=await updateTemplate(e);
  if(state.status!=='APPROVED')return {status:'template_wait'};
  payload.type='template';
  payload.template={name:updateName,language:{code:'en_US'},components:[{type:'body',parameters:[title,detail].map(text=>({type:'text',text}))}]};
 }
 const sent=await meta(e,e.PHONE_ID+'/messages',payload);
 return sent.messages?.[0]?.id?{status:'accepted',id:sent.messages[0].id}:{status:'review',code:sent.error};
}
