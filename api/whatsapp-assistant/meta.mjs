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
  const app=await meta(e,'app?fields=id');
  if(app.error)status.app=app;
  else if(/^\d+$/.test(app.id)){
    if(target?.account){
     const linked=await meta(e,target.account+'/subscribed_apps');
     status.link=linked.error?linked:!!linked.data?.some(row=>row.whatsapp_business_api_data?.id===app.id||row.id===app.id);
    }
    const subs=await meta(e,app.id+'/subscriptions',null,app.id+'|'+e.META_APP_SECRET);
    if(subs.error)status.subscription=subs;
    else {
      const wa=(subs.data||[]).find(s=>s.object==='whatsapp_business_account');
      status.subscription=wa?{active:wa.active,host:new URL(wa.callback_url).hostname,exact:wa.callback_url===origin+path,messages:wa.fields?.some(x=>x.name==='messages'||x==='messages')}:null;
    }
  }
  if(target?.phone?.id && target.phone.status==='CONNECTED' && target.phone.code_verification_status==='VERIFIED' && target.phone.platform_type==='CLOUD_API'){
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
 const accounts=new Set(),checked=new Set();
 const add=id=>{if(/^\d+$/.test(id))accounts.add(id)};
 const matches=p=>digits(p.display_phone_number)===e.TARGET_NUMBER;
 const lookup=async id=>{
  const p=await meta(e,id+fields);
  if(p.error){status.lookupError=p.error;return}
  add(entity(p,'WABA'));
  return p;
 };
 const suggested=await e.DB.prepare("SELECT value FROM control WHERE key='candidate'").first();
 if(/^\d{6,25}$/.test(suggested?.value)){
  const p=await lookup(suggested.value);
  if(p && matches(p))return {phone:p,account:entity(p,'WABA')};
  status.candidate=p?'different number':'inaccessible';
 }
 const seed=await lookup(e.LOOKUP_ID);
 if(seed&&matches(seed))return {phone:seed,account:entity(seed,'WABA')};
 status.search={accounts:0,visibleNumbers:0,errors:[]};
 const search=async()=>{
  for(const id of accounts){
   if(checked.has(id)||checked.size>=10)continue;
   checked.add(id);status.search.accounts++;
   const list=await meta(e,id+'/phone_numbers?fields=id,display_phone_number&limit=100');
   if(list.error){status.search.errors.push([list.error,list.reason]);continue}
   status.search.visibleNumbers+=list.data?.length||0;
   if(list.paging?.next)status.search.truncated=true;
   const hit=list.data?.find(matches);
   if(hit){
    const p=await lookup(hit.id);
    if(p&&matches(p))return {phone:p,account:id};
   }
  }
 };
 const direct=await search();
 if(direct)return direct;
 const business=entity(seed,'BUSINESS');
 const owned=await meta(e,'me/businesses?fields=id&limit=10');
 if(owned.error)status.search.businessError=owned.error;
 if(/^\d+$/.test(business)){
  const assigned=await meta(e,'me/assigned_whatsapp_business_accounts?business='+business+'&fields=id&limit=30');
  for(const row of assigned.data||[])add(row.id);
  const found=await search();
  if(found)return found;
 }
 const businesses=new Set([business,...(owned.data||[]).map(x=>x.id)]);
 for(const bid of Array.from(businesses).slice(0,4)){
  if(!/^\d+$/.test(bid))continue;
  const lists=await Promise.all(['owned_whatsapp_business_accounts','client_whatsapp_business_accounts'].map(kind=>meta(e,bid+'/'+kind+'?fields=id&limit=20')));
  for(const list of lists){
   if(list.error)status.search.errors.push([list.error,list.reason]);
   for(const row of list.data||[])add(row.id);
  }
  const found=await search();
  if(found)return found;
 }
 return null;
}

