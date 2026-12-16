export const origin='https://api.websites.co.zw', path='/webhooks/whatsapp';
export const graph='https://graph.facebook.com/v24.0/';
export const model='@cf/meta/llama-3.1-8b-instruct-fast';
export async function meta(e,endpoint,payload,token=e.WHATSAPP_ACCESS_TOKEN) {
  const r=await fetch(graph+endpoint,{method:payload?'POST':'GET',redirect:'manual',
    signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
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
  if(target?.phone?.id===e.LOOKUP_ID && status.link===true && status.subscription?.exact && status.subscription?.messages && status.subscription?.active && target.phone.status==='CONNECTED' && target.phone.code_verification_status==='VERIFIED' && target.phone.platform_type==='CLOUD_API'){
    await db.prepare("INSERT OR REPLACE INTO control VALUES ('matched_phone',?)").bind(JSON.stringify({id:target.phone.id,number:e.TARGET_NUMBER})).run();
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
 status.user=who.error?who:{expectedId:who.id===e.SYSTEM_USER_ID,expectedName:who.name==='WebsitesZimbabweAutomation'};
 status.scopes=scopes.error?scopes:scopes.data?.filter(x=>/^(whatsapp_business_management|whatsapp_business_messaging|business_management)$/.test(x.permission));
 status.account=account.error?account:{name:account.name};
 status.directory=list.error?list:{match:list.data?.some(p=>p.id===e.LOOKUP_ID && digits(p.display_phone_number)===e.TARGET_NUMBER),more:!!list.paging?.next};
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
    report.phone={status:p.status,verification:p.code_verification_status,platform:p.platform_type,quality:p.quality_rating,send:p.health_status?.can_send_message,
     entities:p.health_status?.entities?.map(x=>({type:x.entity_type,send:x.can_send_message,codes:(x.errors||[]).map(y=>y.error_code)}))};
   }
   const links=await meta(e,e.WABA_ID+'/subscribed_apps');
   if(links.error)report.linkError=links;
   else{
    const rows=links.data||[];
    const current=rows.find(r=>(r.whatsapp_business_api_data?.id||r.id)===app.id);
    report.linked=!!current;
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
