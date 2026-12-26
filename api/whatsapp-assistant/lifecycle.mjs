// Project-scoped temporary preview management. Only signed sender context enters here.
const q=(e,s,...a)=>e.DB.prepare(s).bind(...a);
export const day=86400;
export const draftLife=e=>Math.max(1,Math.min(60,Number(e.WA_DRAFT_DAYS)||14))*day;
const now=()=>Math.floor(Date.now()/1000);
const idPattern=/^[a-f0-9]{32}$/;
export const classifyLifecycle=(text,stage='')=>{
 const t=String(text||'').trim().toLowerCase().replace(/[.!? ]+$/,'');
 if(/^(?:please )?(?:confirm (?:website )?deletion|confirm cancel and delete)$/.test(t))return 'confirm';
 if(/^(?:please )?(?:cancel and delete|delete (?:my |this |that |the )?(?:website|site|demo|draft)(?: (?:draft|demo|preview|and (?:my )?(?:photos|pictures|everything)))?|cancel (?:my |this |the )?(?:website|site|build|project|website build)(?: and delete (?:my |all )?(?:photos|pictures|everything))?|stop building (?:my|the) website|cancel everything|i (?:do not|don['’]t) want (?:the|my|this) website (?:anymore|any more)|i don['’]t want to continue with (?:the|my|this) website)$/.test(t))return 'cancel';
 if(/^(?:please )?(?:delete|remove|clear|forget) (?:all (?:of )?)?(?:my |the )?(?:photos|pictures|images|pics)(?: i sent| from (?:my |this |the )?(?:website|demo|draft))?$/.test(t))return 'photos';
 if(/^(?:please )?(?:delete|remove) (?:my |the )?(?:logo|cover (?:photo|image)|(?:particular|specific) (?:photo|image)|photo \d+)$/.test(t))return 'individual';
 if(/^(?:no,? )?i (?:do not|don['’]t) want to pay (?:right now|now)$/.test(t))return 'pause';
 if(/^(?:save (?:my (?:website|draft) )?for later|pause (?:my |this |the )?(?:website|site|project|build)|i(?:['’]ll| will) come back later|maybe later|not now)$/.test(t))return 'pause';
 if(/^(?:delete (?:all )?my (?:personal |business )?(?:data|information)|i don['’]t want my business information on your system|erase my (?:data|account))$/.test(t))return 'privacy';
 if(/^(?:i (?:do not|don['’]t) like (?:this|the) design|no(?: thanks)?|not interested(?: anymore)?|i(?:['’]ve| have) changed my mind|i(?:['’]m| am) not interested(?: anymore)?|no thank you)$/.test(t)&&['ready','trial','continue','design approved','demo','review','summary','verified'].includes(stage))return 'decline';
 return '';
};
export async function selectedDemos(e,c,{photos=false}={}){
 if(!c.brand||!c.category)return [];
 const project=c.brief?.project||'';
 const rows=(await q(e,`SELECT d.id,d.n,d.expires,coalesce(json_extract(CASE WHEN json_valid(b.value) THEN b.value ELSE '{}' END,'$.project'),'') project
  FROM wa_demos d LEFT JOIN control b ON b.key='brief:'||d.id WHERE d.phone=? AND d.brand=? AND d.template=? ORDER BY d.rowid DESC LIMIT 101`,c.phone,c.brand,c.category).all()).results;
 if(rows.length>100)throw Error('review');
 // Legacy previews have no project identifier. They are the current legacy group
 // only if no distinct project has been selected. Never mix new project groups.
 return rows.filter(r=>(project?r.project===project:!r.project)&&(!photos||r.n>0));
}
export async function enqueuePreviewDeletion(e,rows,reason){
 if(!rows.length)return;
 const stmts=[];
 for(const row of rows){
  if(!idPattern.test(row.id)||!Number.isInteger(row.n)||row.n<0||row.n>6)throw Error('invalid preview');
  stmts.push(q(e,`INSERT OR IGNORE INTO wa_preview_deletion(id,n,reason,status,created,updated,next_attempt)
    SELECT id,n,?,'pending',unixepoch(),unixepoch(),unixepoch() FROM wa_demos WHERE id=?`,reason,row.id),
   q(e,'DELETE FROM wa_demos WHERE id=? AND EXISTS(SELECT 1 FROM wa_preview_deletion WHERE id=?)',row.id,row.id),
   q(e,'DELETE FROM wa_demo_options WHERE id=?',row.id),
   q(e,'DELETE FROM wa_preview_events WHERE id=?',row.id),
   q(e,'DELETE FROM control WHERE key IN (?,?) OR (key LIKE \'trial:%\' AND json_valid(value) AND json_extract(value,\'$.id\')=?)','brief:'+row.id,'studio:'+row.id,row.id));
 }
 // D1 batches are atomic; once committed, neither the preview nor its transfer
 // capability is usable, even if storage deletion is temporarily unavailable.
 for(let i=0;i<stmts.length;i+=40)await e.DB.batch(stmts.slice(i,i+40));
}
const photoKeys=row=>[...Array.from({length:row.n},(_,i)=>'photos/'+row.id+'/'+i),'photos/'+row.id+'/cover-v2.jpg'];
export async function retryPreviewDeletion(e,ids=null){
 const args=ids?.length?[...ids]:[];
 const rows=(await q(e,`SELECT id,n,attempts FROM wa_preview_deletion WHERE status='pending' AND next_attempt<=unixepoch()${ids?.length?' AND id IN ('+ids.map(()=>'?').join(',')+')':''} LIMIT 25`,...args).all()).results;
 for(const row of rows){
  try{
   if(row.n){const keys=photoKeys(row);await e.PHOTOS.delete(keys);for(const key of keys)if(await e.PHOTOS.head(key))throw Error('object remains');}
   await q(e,"UPDATE wa_preview_deletion SET status='deleted',updated=unixepoch(),next_attempt=0,error=NULL WHERE id=?",row.id).run();
  }catch{
   await q(e,"UPDATE wa_preview_deletion SET attempts=attempts+1,updated=unixepoch(),next_attempt=unixepoch()+?,error='storage_retry' WHERE id=?",Math.min(43200,60*2**Math.min(row.attempts,9)),row.id).run();
  }
 }
 if(!ids?.length)return rows.length;
 const remaining=await q(e,"SELECT count(*) n FROM wa_preview_deletion WHERE status!='deleted' AND id IN ("+ids.map(()=>'?').join(',')+")",...ids).first();
 return remaining.n===0;
}
export async function photoRemoval(e,c,seq,{all=false}={}){
 const rows=all?(await q(e,'SELECT id,n FROM wa_demos WHERE phone=? AND n>0 LIMIT 101',c.phone).all()).results:await selectedDemos(e,c,{photos:true});
 if(rows.length>100)throw Error('review');
 await enqueuePreviewDeletion(e,rows,'photos');
 await q(e,"DELETE FROM wa_media WHERE phone=? AND mid IN (SELECT mid FROM turns WHERE phone=? AND seq<=?)",c.phone,c.phone,seq).run();
 delete c.brief.photos;delete c.brief.nextPhoto;
 return !rows.length||await retryPreviewDeletion(e,rows.map(r=>r.id));
}
export async function cleanupPreviews(e,{dry=false}={}){
 // Expiry is enforced at read time. Existing links retain their issued expiry.
 // A three-day database grace allows review while photo objects keep the 24h R2 TTL.
 const rows=(await q(e,"SELECT id,n FROM wa_demos WHERE expires<=unixepoch()-? ORDER BY expires LIMIT 25",Math.max(0,Math.min(14,Number(e.WA_DEMO_GRACE_DAYS??3)))*day).all()).results;
 if(dry)return {eligible:rows.length,photos:rows.reduce((n,r)=>n+r.n,0)};
 await enqueuePreviewDeletion(e,rows,'expired');await retryPreviewDeletion(e);
 // No phone, business name, or media remains in completed job records.
 await q(e,"DELETE FROM wa_preview_deletion WHERE status='deleted' AND updated<unixepoch()-7776000").run();
 return rows.length;
}
export async function cancelProject(e,c,m){
 const rows=await selectedDemos(e,c);
 const native=(await q(e,"SELECT value FROM control WHERE key=?",'native:'+c.phone).first());
 const n=native?JSON.parse(native.value):{};
 if(n.site)return {protected:true};
 // The account service atomically fences derived site IDs against a concurrent
 // import. Outbound service cannot be reached through public routes.
 const data={phone:c.phone,action:'checkout',op:c.brief?.outreach?'lifecycle-outreach':'lifecycle-cancel',ts:m.ts,
  ref:c.brief?.outreach||undefined,ids:rows.map(r=>r.id),brand:c.brand,template:c.category,project:c.brief?.project||''};
 if(!e.MERCHANT)return {protected:true};
 const res=await e.MERCHANT.fetch('https://merchant.internal/',{method:'POST',body:JSON.stringify(data)});
 const gate=await res.json().catch(()=>({}));
 if(!res.ok||!gate.ok)return {protected:true};
 await enqueuePreviewDeletion(e,rows,'cancelled');
 const project=c.brief?.project||'';
 await e.DB.batch([
  q(e,"DELETE FROM wa_media WHERE phone=? AND mid IN(SELECT mid FROM turns WHERE phone=? AND seq<=?)",c.phone,c.phone,m.seq),
  q(e,"DELETE FROM control WHERE key IN (?,?,?,?)",'sales:'+c.phone,'native:'+c.phone,'buttons:'+c.phone,'cancel:'+c.phone),
  q(e,"DELETE FROM control WHERE key LIKE 'draft:%' AND substr(key,1,length(?))=? AND json_valid(value) AND json_extract(value,'$.brand')=? AND json_extract(value,'$.category')=? AND coalesce(json_extract(value,'$.brief.project'),'')=?",'draft:'+c.phone+':','draft:'+c.phone+':',c.brand,c.category,project),
  ...(project?[q(e,"UPDATE turns SET input='[deleted project]',output=NULL WHERE phone=? AND seq IN(SELECT seq FROM wa_project_turns WHERE project=?) AND seq<?",c.phone,project,m.seq),q(e,"DELETE FROM wa_project_turns WHERE project=?",project)]:[]),
  q(e,"DELETE FROM control WHERE key LIKE 'trial:%' AND json_valid(value) AND json_extract(value,'$.phone')=? AND json_extract(value,'$.brand')=? AND json_extract(value,'$.template')=? AND coalesce(json_extract(value,'$.project'),'')=?",c.phone,c.brand,c.category,project)
 ]);
 c.brand='';c.category='';c.step='';c.brief={};
 const done=!rows.length||await retryPreviewDeletion(e,rows.map(r=>r.id));
 return {ok:true,pending:!done||!!gate.pending};
}

// Revoke all older photo-bearing revisions of this project and publish a
// new revision containing only the retained images. No cross-project access.
export async function removeIndividualPhoto(e,c,input){
 const rows=await selectedDemos(e,c,{photos:true});
 if(!rows.length)return {missing:true};
 const latest=rows.find(r=>r.id===c.brief.previewId)||rows[0];
 if(latest.expires<=now())return {missing:true};
 const opts=await q(e,'SELECT * FROM wa_demo_options WHERE id=?',latest.id).first()||{logo:-1,cover:-1,accent:''};
 const numbered=/photo\s+(\d+)/i.exec(input);
 const target=/\blogo\b/i.test(input)?opts.logo:/\bcover\b/i.test(input)?(opts.cover>=0?opts.cover:Array.from({length:latest.n},(_,i)=>i).find(i=>i!==opts.logo)):numbered?+numbered[1]-1:-1;
 if(!Number.isInteger(target)||target<0||target>=latest.n)return {missing:true};
 const brief=await q(e,'SELECT value FROM control WHERE key=?','brief:'+latest.id).first();
 if(!brief)return {missing:true};
 const id=crypto.randomUUID().replaceAll('-',''),remaining=Array.from({length:latest.n},(_,i)=>i).filter(i=>i!==target);
 const keys=[];
 try{
  for(const [j,i] of remaining.entries()){
   const asset=await e.PHOTOS.get('photos/'+latest.id+'/'+i);if(!asset)throw Error('expired');
   const key='photos/'+id+'/'+j;keys.push(key);await e.PHOTOS.put(key,asset.body,{httpMetadata:asset.httpMetadata});
  }
  // New revision keeps original access deadline. If the last photo is removed,
  // the text-only draft remains available for the normal draft lifetime.
  await e.DB.batch([
   q(e,'INSERT INTO wa_demos VALUES(?,?,?,?,?,?)',id,c.phone,c.brand,c.category,remaining.length,remaining.length?latest.expires:now()+draftLife(e)),
   q(e,'INSERT INTO wa_demo_options(id,logo,cover,accent) VALUES(?,?,?,?)',id,remaining.indexOf(opts.logo),remaining.indexOf(opts.cover),opts.accent||''),
   q(e,'INSERT INTO control(key,value) VALUES(?,?)','brief:'+id,brief.value)
  ]);
 }catch(err){if(keys.length)await e.PHOTOS.delete(keys).catch(()=>{});throw err;}
 await enqueuePreviewDeletion(e,rows,'photo_revision');
 c.brief.previewId=id;if(!remaining.length)delete c.brief.photos;
 return {id,pending:!await retryPreviewDeletion(e,rows.map(r=>r.id))};
}

// Private service binding from the authenticated admin API only. The public
// webhook route never exposes this endpoint. No phone data is returned to UI.
export async function lifecycleAdminPreview(req,e){
 const input=await req.json();
 if(input.action==='list'){
  const rows=(await q(e,`SELECT d.id,d.brand,d.template,d.n,d.expires,coalesce(v.opens,0) opens,v.first_open,v.last_open
    FROM wa_demos d LEFT JOIN wa_preview_events v ON v.id=d.id ORDER BY d.expires DESC LIMIT 200`).all()).results;
  const jobs=(await q(e,"SELECT id,status,reason,created,updated,attempts,error,n FROM wa_preview_deletion ORDER BY updated DESC LIMIT 100").all()).results;
  const metrics=await q(e,`SELECT count(*) total,sum(expires>unixepoch()) active,sum(expires<=unixepoch()) expired,
   sum(n>0 AND expires>unixepoch()) photos FROM wa_demos`).first();
  return Response.json({rows,jobs,metrics,dry:await cleanupPreviews(e,{dry:true})});
 }
 if(!idPattern.test(input.id||''))return new Response(null,{status:400});
 const row=await q(e,"SELECT id,n,expires,phone,brand,template FROM wa_demos WHERE id=?",input.id).first();
 if(input.action==='inspect')return Response.json(row?{id:row.id,phone:row.phone,brand:row.brand,template:row.template,n:row.n,expires:row.expires}:{missing:true});
 if(input.action==='revoke'&&row){
  await enqueuePreviewDeletion(e,[row],'admin');
  const done=await retryPreviewDeletion(e,[row.id]);
  return Response.json({ok:true,pending:!done});
 }
 if(input.action==='extend'&&row&&!row.n&&row.expires>now()&&Number.isInteger(input.days)&&input.days>0&&input.days<=30){
  await q(e,"UPDATE wa_demos SET expires=expires+? WHERE id=? AND n=0 AND expires>unixepoch()",input.days*day,row.id).run();
  return Response.json({ok:true});
 }
 if(input.action==='retry'){
  await q(e,"UPDATE wa_preview_deletion SET next_attempt=unixepoch() WHERE id=? AND status='pending'",input.id).run();
  return Response.json({ok:true,pending:!await retryPreviewDeletion(e,[input.id])});
 }
 return Response.json({ok:false,protected:true},{status:409});
}
