// BEGIN WEBSITE LIFECYCLE (shared source embedded by sync-lifecycle.mjs)
const lifecycleQ=(env,sql,...args)=>env.DB.prepare(sql).bind(...args);
const lifecycleDay=86400;
const lifecycleNow=()=>Math.floor(Date.now()/1000);
// Fail closed if dependencies cannot be queried. Actual transactions and
// deliberately authorized EcoCash demo tests are never auto-deleted.
const lifecycleProtection=(alias='s')=>[
 'payments','addons','subscriptions','orders','bookings','domain_jobs','domains','custom_domains','email_routes',
 'store_payments_subscriptions','merchant_links','demo_prompt','form_leads','newsletter_subscribers','domain_wishes','direct_claim','wa_orders'
].map(t=>`NOT EXISTS(SELECT 1 FROM ${t} p WHERE p.site_id=${alias}.id)`).join(' AND ');
const lifecycleEligible=(alias='s',state='draft')=>`${alias}.status='${state}' AND ${alias}.published_at IS NULL AND ${alias}.expires_at IS NULL AND
 ${lifecycleProtection(alias)} AND EXISTS(SELECT 1 FROM owners o WHERE o.id=${alias}.owner_id) AND (coalesce(${alias}.is_prospect_demo,0)=1 OR NOT EXISTS(SELECT 1 FROM owners o WHERE o.id=${alias}.owner_id AND o.is_demo=1))`;
async function lifecycleSiteId(source){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('whatsapp-draft-v1:'+source));
 return 'site_'+Array.from(new Uint8Array(bytes).slice(0,12),b=>b.toString(16).padStart(2,'0')).join('');
}
async function lifecycleFence(env,data){
 if(!Array.isArray(data.ids)||data.ids.length>100||data.ids.some(x=>!/^[a-f0-9]{32}$/.test(x)))return {ok:false};
 const sources=[...new Set([...data.ids,...(data.brand&&data.template?[data.phone+'|'+data.brand+'|'+data.template]:[])])];
 if(!sources.length)return {ok:true};
 const ids=await Promise.all(sources.map(lifecycleSiteId));
 // One statement atomically fences every source only if none has already been imported.
 const idsJson=JSON.stringify(ids);
 const r=await lifecycleQ(env,`INSERT OR IGNORE INTO wa_cancelled_sources(site_id)
   SELECT value FROM json_each(?1) WHERE NOT EXISTS(SELECT 1 FROM sites WHERE id IN(SELECT value FROM json_each(?1)))`,idsJson).run();
 const check=await lifecycleQ(env,`SELECT count(*) n FROM wa_cancelled_sources WHERE site_id IN(SELECT value FROM json_each(?1)) AND NOT EXISTS(SELECT 1 FROM sites WHERE id IN(SELECT value FROM json_each(?1)))`,idsJson).first();
 return {ok:check.n===ids.length};
}
async function lifecycleEnqueue(env,id,{actor,reason,owner=null,prospect=false,cutoff=null}){
 if(!/^site_[a-f0-9]{16,24}$/.test(id)||!['admin','owner','whatsapp','cron'].includes(actor))return {ok:false};
 const guard=`id=?1 AND ${lifecycleEligible('sites')} AND (?2 IS NULL OR owner_id=?2)
 AND (?3=0 OR (is_prospect_demo=1 AND demo_claimed_at IS NULL))
 AND (?4 IS NULL OR EXISTS(SELECT 1 FROM preview_tokens p WHERE p.site_id=sites.id AND p.purpose='demo'
 GROUP BY p.site_id HAVING MAX(p.expires_at)<=?4))`;
 // State change and token revocation must commit together. Conditional status
 // prevents a concurrent claim or payment that has won the database write.
 const result=await env.DB.batch([
  lifecycleQ(env,`UPDATE sites SET status='deletion_pending',updated_at=unixepoch() WHERE ${guard}`,id,owner,prospect?1:0,cutoff),
  lifecycleQ(env,`INSERT OR IGNORE INTO site_lifecycle_jobs(site_id,reason,actor,status,next_attempt)
    SELECT ?,?,?,'pending',unixepoch()+360 WHERE changes()=1`,id,reason,actor),
  lifecycleQ(env,`DELETE FROM preview_tokens WHERE site_id=? AND EXISTS(SELECT 1 FROM sites WHERE id=? AND status='deletion_pending')`,id,id),
  lifecycleQ(env,`DELETE FROM outreach_editor_grants WHERE site_id=? AND EXISTS(SELECT 1 FROM sites WHERE id=? AND status='deletion_pending')`,id,id),
  lifecycleQ(env,`DELETE FROM editor_preview WHERE site_id=? AND EXISTS(SELECT 1 FROM sites WHERE id=? AND status='deletion_pending')`,id,id)
 ]);
 if(!result[0].meta.changes)return {ok:false,protected:true};
 return {ok:true,pending:true};
}
async function lifecycleDryRun(env){
 const cutoff=lifecycleNow()-Math.max(0,Math.min(30,Number(env.DEMO_DELETE_GRACE_DAYS??3)))*lifecycleDay;
 const row=await lifecycleQ(env,`SELECT count(*) candidates,sum(CASE WHEN ${lifecycleEligible('s')} THEN 1 ELSE 0 END) eligible
 FROM sites s WHERE s.status='draft' AND s.is_prospect_demo=1 AND s.demo_claimed_at IS NULL
 AND (SELECT max(expires_at) FROM preview_tokens p WHERE p.site_id=s.id AND p.purpose='demo')<=?`,cutoff).first();
 return {candidates:row.candidates||0,eligible:row.eligible||0,protected:(row.candidates||0)-(row.eligible||0)};
}
async function lifecycleExpired(env){
 const cutoff=lifecycleNow()-Math.max(0,Math.min(30,Number(env.DEMO_DELETE_GRACE_DAYS??3)))*lifecycleDay;
 const rows=(await lifecycleQ(env,`SELECT s.id FROM sites s WHERE ${lifecycleEligible('s')} AND is_prospect_demo=1 AND demo_claimed_at IS NULL
 AND (SELECT max(expires_at) FROM preview_tokens p WHERE p.site_id=s.id AND p.purpose='demo')<=? LIMIT 25`,cutoff).all()).results;
 for(const r of rows)await lifecycleEnqueue(env,r.id,{actor:'cron',reason:'expired',prospect:true,cutoff});
 return rows.length;
}
async function lifecycleRetry(env,id=null){
 const jobs=(await lifecycleQ(env,`SELECT * FROM site_lifecycle_jobs WHERE status='pending' AND next_attempt<=unixepoch()${id?' AND site_id=?':''} ORDER BY next_attempt LIMIT 5`,...(id?[id]:[])).all()).results;
 for(const job of jobs){
  const site=job.site_id;
  // A bounded lease prevents two processors deleting the same prefix together.
  const lock=await lifecycleQ(env,"UPDATE site_lifecycle_jobs SET next_attempt=unixepoch()+300,updated=unixepoch() WHERE site_id=? AND status='pending' AND next_attempt<=unixepoch()",site).run();
  if(!lock.meta.changes)continue;
  try{
   const valid=await lifecycleQ(env,`SELECT id FROM sites s WHERE s.id=? AND ${lifecycleEligible('s','deletion_pending')}`,site).first();
   if(!valid){await lifecycleQ(env,"UPDATE site_lifecycle_jobs SET status='review',error='protected_or_missing',updated=unixepoch() WHERE site_id=?",site).run();continue;}
   if(!env.TRIAL_FILES)throw Error('storage unavailable');
   // Discover only the exact site prefix. Persist each key before deletion so an
   // R2/API failure can be retried without losing the metadata. No bucket scan.
   if(job.cursor!=='done'){
    const page=await env.TRIAL_FILES.list({prefix:'sites/'+site+'/',limit:50,...(job.cursor?{cursor:job.cursor}:{})});
    if(page.objects.length)await env.DB.batch(page.objects.map(o=>lifecycleQ(env,"INSERT OR IGNORE INTO site_lifecycle_assets(site_id,key) VALUES(?,?)",site,o.key)));
    await lifecycleQ(env,"UPDATE site_lifecycle_jobs SET cursor=? WHERE site_id=?",page.truncated?page.cursor:'done',site).run();
    if(page.truncated){await lifecycleQ(env,"UPDATE site_lifecycle_jobs SET next_attempt=unixepoch() WHERE site_id=?",site).run();continue;}
   }
   const assets=(await lifecycleQ(env,"SELECT key,status FROM site_lifecycle_assets WHERE site_id=? AND status IN ('pending','purge') LIMIT 20",site).all()).results;
   for(const asset of assets){
    if(!asset.key.startsWith('sites/'+site+'/'))throw Error('scope');
    // Keep objects referenced by any other website, product or editor snapshot.
    const shared=await lifecycleQ(env,`SELECT 1 FROM sites WHERE id<>?1 AND instr(coalesce(content,''),?2)>0
      UNION ALL SELECT 1 FROM products WHERE site_id<>?1 AND (instr(coalesce(image_url,''),?2)>0 OR digital_asset_key=?2)
      UNION ALL SELECT 1 FROM editor_preview WHERE site_id<>?1 AND instr(data,?2)>0
      UNION ALL SELECT 1 FROM site_pages WHERE site_id<>?1 AND instr(coalesce(html_content,''),?2)>0
      UNION ALL SELECT 1 FROM product_variants v JOIN products p ON p.id=v.product_id WHERE p.site_id<>?1 AND instr(coalesce(v.image_url,''),?2)>0 LIMIT 1`,site,asset.key).first();
    if(shared){await lifecycleQ(env,"UPDATE site_lifecycle_assets SET status='shared' WHERE site_id=? AND key=?",site,asset.key).run();continue;}
    if(asset.status==='pending'){
     await env.TRIAL_FILES.delete(asset.key);
     if(await env.TRIAL_FILES.head(asset.key))throw Error('storage remains');
     await lifecycleQ(env,"UPDATE site_lifecycle_assets SET status='purge' WHERE site_id=? AND key=?",site,asset.key).run();
    }
    // Global asset URL purge; never claim completion if purge cannot be verified.
    if(!env.CF_API_TOKEN||!env.CF_ZONE_ID)throw Error('purge unavailable');
    const purge=await fetch('https://api.cloudflare.com/client/v4/zones/'+env.CF_ZONE_ID+'/purge_cache',{method:'POST',
      headers:{Authorization:'Bearer '+env.CF_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({files:['https://assets.websites.co.zw/'+asset.key.split('/').map(encodeURIComponent).join('/')]}),signal:AbortSignal.timeout(8000)});
    if(!purge.ok||!(await purge.json()).success)throw Error('purge failed');
    await lifecycleQ(env,"UPDATE site_lifecycle_assets SET status='deleted' WHERE site_id=? AND key=?",site,asset.key).run();
   }
   const counts=await lifecycleQ(env,`SELECT count(*) total,sum(status='deleted') deleted,sum(status='shared') shared,
     sum(status IN ('pending','purge')) pending FROM site_lifecycle_assets WHERE site_id=?`,site).first();
   if(counts.pending){await lifecycleQ(env,"UPDATE site_lifecycle_jobs SET next_attempt=unixepoch(),assets_deleted=?,shared_assets=? WHERE site_id=?",counts.deleted||0,counts.shared||0,site).run();continue;}
   // Recheck in the final transaction. No payment or claim may appear between
   // the protected-state check and deletion; dependent rows are scoped to this site.
   const guard=`EXISTS(SELECT 1 FROM sites s WHERE s.id=?1 AND ${lifecycleEligible('s','deletion_pending')})`;
   const optional=await lifecycleQ(env,"SELECT name FROM sqlite_master WHERE type='table' AND name='school_history'").first();
   const ordinary=[...(optional?['school_history']:[]),'site_pages','site_visits','ai_generations','booking_services','resources','outreach_sends','outreach_metrics','demo_prompt_access','demo_prompt_tester','editor_preview','outreach_editor_grants','preview_tokens'];
   const stmts=[
     lifecycleQ(env,`DELETE FROM product_variants WHERE product_id IN(SELECT id FROM products WHERE site_id=?1) AND ${guard}`,site),
     lifecycleQ(env,`DELETE FROM variant_options WHERE product_id IN(SELECT id FROM products WHERE site_id=?1) AND ${guard}`,site),
     lifecycleQ(env,`DELETE FROM products WHERE site_id=?1 AND ${guard}`,site),
     ...ordinary.map(t=>lifecycleQ(env,`DELETE FROM ${t} WHERE site_id=?1 AND ${guard}`,site)),
     lifecycleQ(env,`DELETE FROM sites WHERE id=?1 AND ${lifecycleEligible('sites','deletion_pending')}`,site),
     lifecycleQ(env,"UPDATE site_lifecycle_jobs SET status='deleted',updated=unixepoch(),next_attempt=0,error=NULL,assets_deleted=?2,shared_assets=?3 WHERE site_id=?1 AND changes()=1",site,counts.deleted||0,counts.shared||0)
   ];
   const result=await env.DB.batch(stmts);
   if(!result.at(-2).meta.changes)throw Error('protected');
   await lifecycleQ(env,"DELETE FROM site_lifecycle_assets WHERE site_id=?",site).run();
  }catch{
   await lifecycleQ(env,"UPDATE site_lifecycle_jobs SET attempts=attempts+1,updated=unixepoch(),next_attempt=unixepoch()+?,error='cleanup_retry' WHERE site_id=? AND status='pending'",Math.min(43200,60*2**Math.min(job.attempts,9)),site).run();
  }
 }
 return jobs.length;
}

async function lifecycleAdmin(request,env,origin){
 if(!resolveAdmin(request,env))return jsonResp({error:'unauthorized'},401,origin);
 const response=(obj,status=200)=>{const r=jsonResp(obj,status,origin);r.headers.set('Cache-Control','no-store');return r;};
 const wa=async data=>{if(!env.WA_TRANSFER)throw Error('unavailable');const r=await env.WA_TRANSFER.fetch('https://transfer.internal/lifecycle',{method:'POST',body:JSON.stringify(data)});return r.json();};
 if(request.method==='GET'){
  const rows=(await lifecycleQ(env,`SELECT s.id,s.site_name,s.template_id,s.status,s.created_at,s.updated_at,s.is_prospect_demo,s.demo_claimed_at,
   (SELECT MAX(expires_at) FROM preview_tokens p WHERE p.site_id=s.id AND p.purpose='demo') expiry,
   m.first_open,m.last_open,m.opens,m.claim_started,m.changes_requested,m.copied,
   (SELECT max(sent_at) FROM outreach_sends WHERE site_id=s.id) sent,
   CASE WHEN ${lifecycleEligible('s')} THEN 0 ELSE 1 END protected,
   CASE WHEN EXISTS(SELECT 1 FROM payments p WHERE p.site_id=s.id AND p.status='pending') THEN 'pending'
   WHEN EXISTS(SELECT 1 FROM payments p WHERE p.site_id=s.id AND p.status='paid') THEN 'paid' ELSE 'none' END payment
   FROM sites s LEFT JOIN outreach_metrics m ON m.site_id=s.id WHERE s.is_prospect_demo=1 OR s.demo_claimed_at IS NOT NULL OR s.status IN ('draft','deletion_pending')
   ORDER BY s.updated_at DESC LIMIT 200`).all()).results;
  const jobs=(await lifecycleQ(env,"SELECT site_id,reason,actor,status,created,updated,attempts,assets_deleted,shared_assets,error FROM site_lifecycle_jobs ORDER BY updated DESC LIMIT 100").all()).results;
  const metrics=(await lifecycleQ(env,"SELECT status,count(*) n FROM sites GROUP BY status").all()).results;
  const whatsapp=await wa({action:'list'}).catch(()=>null);
  const requests=(await lifecycleQ(env,"SELECT id,site_id,kind,status,created FROM lifecycle_requests ORDER BY created DESC LIMIT 100").all()).results;
  return response({rows,jobs,metrics,whatsapp,requests,dry:await lifecycleDryRun(env)});
 }
 const body=await readJson(request);
 if(body.action==='dry-run')return response({site:await lifecycleDryRun(env),whatsapp:(await wa({action:'list'}).catch(()=>null))?.dry||null});
 if(body.confirm!==true)return response({error:'confirmation_required'},400);
 const id=String(body.id||'');
 if(body.source==='whatsapp'){
  if(!/^[a-f0-9]{32}$/.test(id))return response({error:'invalid'},400);
  if(body.action==='retry')return response(await wa({action:'retry',id}));
  if(body.action==='extend')return response(await wa({action:'extend',id,days:body.days}));
  if(body.action==='delete'){
   const r=await wa({action:'inspect',id});
   if(r.missing||!r.phone)return response({error:'missing'},404);
   const fence=await lifecycleFence(env,{ids:[id],phone:r.phone,brand:r.brand,template:r.template});
   if(!fence.ok)return response({error:'protected_site'},409);
   return response(await wa({action:'revoke',id}));
  }
  return response({error:'invalid'},400);
 }
 if(!/^site_[a-f0-9]{16,24}$/.test(id))return response({error:'invalid'},400);
 if(body.action==='retry'){
  await lifecycleQ(env,"UPDATE site_lifecycle_jobs SET next_attempt=unixepoch() WHERE site_id=? AND status='pending'",id).run();
  return response({ok:true,pending:true});
 }
 if(body.action==='extend'){
  if(!Number.isInteger(body.days)||body.days<1||body.days>30)return response({error:'invalid_days'},400);
  const r=await lifecycleQ(env,`UPDATE preview_tokens SET expires_at=expires_at+? WHERE site_id=? AND purpose='demo' AND expires_at>unixepoch()
   AND EXISTS(SELECT 1 FROM sites s WHERE s.id=preview_tokens.site_id AND s.is_prospect_demo=1 AND s.demo_claimed_at IS NULL AND ${lifecycleEligible('s')})`,body.days*lifecycleDay,id).run();
  if(r.meta.changes)await lifecycleQ(env,"INSERT INTO site_lifecycle_events(site_id,actor,action,detail) VALUES(?,'admin','extended',?)",id,JSON.stringify({days:body.days,reason:String(body.reason||'requested extension').slice(0,120)})).run();
  return response({ok:!!r.meta.changes},r.meta.changes?200:409);
 }
 if(body.action==='delete'){
  const result=await lifecycleEnqueue(env,id,{actor:'admin',reason:'declined',prospect:true});
  return response(result,result.ok?202:409);
 }
 return response({error:'invalid'},400);
}
async function lifecycleCustomerRequest(request,env,origin){
 const owner=await resolveOwner(request,env);
 if(!owner)return jsonResp({error:'unauthorized'},401,origin);
 const body=await readJson(request);
 // Keep formal account deletion and cancellation of paying services with a
 // verified support operator. No auto-refunds, no deletion of financial records.
 if(['data-deletion','subscription-cancellation'].includes(body.action)){
  if(body.action==='subscription-cancellation'&&(!body.id||!await lifecycleQ(env,"SELECT 1 FROM sites WHERE id=? AND owner_id=?",body.id,owner).first()))return jsonResp({error:'forbidden'},403,origin);
  const existing=await lifecycleQ(env,"SELECT id FROM lifecycle_requests WHERE owner_id=? AND site_id IS ? AND kind=? AND status='open'",owner,body.id||null,body.action).first();
  const ref=existing?.id||'req_'+crypto.randomUUID().replaceAll('-','');
  if(!existing)await lifecycleQ(env,"INSERT INTO lifecycle_requests(id,owner_id,site_id,kind,status) VALUES(?,?,?,?, 'open')",ref,owner,body.id||null,body.action).run();
  return jsonResp({ok:true,reference:ref,requiresSupport:true,message:'Your verified support request was recorded. Contact Lenni to complete it. No subscription or customer data has been deleted.',url:'https://wa.me/263791121374?text='+encodeURIComponent(body.action==='data-deletion'?'I would like help deleting my account information':'I would like to cancel my subscription')},200,origin);
 }
 return jsonResp({error:'invalid'},400,origin);
}
// END WEBSITE LIFECYCLE
