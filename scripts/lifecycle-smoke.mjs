import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync as read} from 'node:fs';
import {classifyLifecycle,selectedDemos,photoRemoval,retryPreviewDeletion,cancelProject,cleanupPreviews,removeIndividualPhoto,draftLife} from '../api/whatsapp-assistant/lifecycle.mjs';
import {prepare,serveDemo,transfer} from '../api/whatsapp-assistant/gallery.mjs';
const src=p=>read(new URL('../'+p,import.meta.url),'utf8');
function adapter(sqlite){
 return {prepare(sql){
  const build=args=>{let vals=[],numbered=false;const stmt=sqlite.prepare(sql.replace(/\?(\d+)/g,(_,n)=>{numbered=true;vals.push(args[Number(n)-1]);return '?'}));return [stmt,numbered?vals:args]};
  const bind=(...args)=>({first:async()=>{const [s,a]=build(args);return s.get(...a)||null},all:async()=>{const [s,a]=build(args);return {results:s.all(...a)}},run:async()=>{const [s,a]=build(args);return {meta:{changes:Number(s.run(...a).changes)}}}});
  return {bind,...bind()};
 },async batch(list){sqlite.exec('BEGIN');try{const r=[];for(const s of list)r.push(await s.run());sqlite.exec('COMMIT');return r;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
}
function bucket(){
 const files=new Map();let fail=false;return {files,setFail(x){fail=x},async put(k,b){files.set(k,b)},async get(k){if(!files.has(k))return null;return {body:files.get(k),httpMetadata:{contentType:'image/png'},size:20}},async head(k){return files.has(k)?{}:null},async delete(keys){if(fail)throw Error('injected failure');for(const k of Array.isArray(keys)?keys:[keys])files.delete(k)},async list({prefix}){return {objects:[...files.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),truncated:false}}};
}
const now=Math.floor(Date.now()/1000);
for(const [msg,stage,expected] of [
 ['No','photos',''],['No','name',''],['No','details',''],['No','ready','decline'],['No, I don’t want to pay right now','ready','pause'],
 ['Please cancel my website','details','cancel'],['Stop building my website','details','cancel'],['Please delete all my photos','photos','photos'],
 ['DELETE LOGO','ready','individual'],['DELETE PHOTO 2','ready','individual'],['STOP','ready',''],['Delete all my personal data','ready','privacy'],
 ['Cancel','ready',''],['maybe later','ready','pause'],['Confirm deletion','ready','confirm']
])assert.equal(classifyLifecycle(msg,stage),expected,msg);
const wdb=new DatabaseSync(':memory:');wdb.exec(src('api/whatsapp-assistant/schema.sql'));
const w={DB:adapter(wdb),PHOTOS:bucket(),TARGET_NUMBER:'263791121374',MERCHANT:{fetch:async()=>Response.json({ok:true})}};
const phone='15550000001',other='15550000002',proj='a'.repeat(32),otherProj='b'.repeat(32);
const id=i=>Number(i).toString(16).padStart(32,'0');
const st=(n,idProject=proj,owner=phone,brand='Fixture Shop',expiry=now+86400)=>{
 wdb.prepare('INSERT INTO wa_demos VALUES(?,?,?,?,?,?)').run(id(n),owner,brand,'grill-house',2,expiry);
 wdb.prepare('INSERT INTO wa_demo_options(id,logo,cover) VALUES(?,?,?)').run(id(n),0,1);
 wdb.prepare('INSERT INTO control VALUES(?,?)').run('brief:'+id(n),JSON.stringify({personalized:true,project:idProject,city:'Gwanda',offer:'Braai'}));
 for(let i=0;i<2;i++)w.PHOTOS.files.set('photos/'+id(n)+'/'+i,new Uint8Array([1,2,3]));
};
st(1);st(2);st(3,otherProj);st(4,proj,other);st(5,proj,phone,'Different Shop');
let c={phone,brand:'Fixture Shop',category:'grill-house',state:'bot',lang:'en',step:'ready',brief:{project:proj,previewId:id(2)}};
assert.equal((await selectedDemos(w,c)).length,2);
assert.equal(draftLife(w),14*86400);
const m=(input,choice=false)=>({kind:'text',input,seq:50,ts:now,choice,mid:'wamid.fixture'});
const non=await prepare(w,c,m('No thanks'),[]);
assert.match(non.output,/save.*later/i);assert.ok(non.options.some(x=>x[0]==='Cancel and delete'));
assert.equal(wdb.prepare('SELECT count(*) n FROM wa_demos').get().n,5);
const pause=await prepare(w,c,m('Save for later',true),[]);assert.match(pause.output,/saved for later/i);
assert.match((await prepare(w,c,m('Confirm deletion'),[])).output,/expired|changed/i);
const request=await prepare(w,c,m('Please cancel my website'),[]);assert.match(request.output,/permanently cancel/i);
w.MERCHANT={fetch:async()=>Response.json({ok:false})};
assert.match((await prepare(w,c,m('Confirm deletion'),[])).output,/cannot safely delete/i);
assert.equal(wdb.prepare('SELECT count(*) n FROM wa_demos').get().n,5);
w.MERCHANT={fetch:async()=>Response.json({ok:true})};
w.PHOTOS.setFail(true);
const cancelled=await prepare(w,c,m('Confirm deletion'),[]);
assert.match(cancelled.output,/cleanup is pending/i);
assert.deepEqual(wdb.prepare('SELECT id FROM wa_demos ORDER BY id').all().map(x=>x.id),[id(3),id(4),id(5)]);
assert.equal(c.brand,'');
assert.equal((await serveDemo(w,new Request('https://api.websites.co.zw/webhooks/whatsapp/demo/'+id(1)),new URL('https://api.websites.co.zw/webhooks/whatsapp/demo/'+id(1)),null)).status,404);
assert.equal(wdb.prepare("SELECT count(*) n FROM wa_preview_deletion WHERE status='pending'").get().n,2);
w.PHOTOS.setFail(false);wdb.exec("UPDATE wa_preview_deletion SET next_attempt=0");
assert.equal(await retryPreviewDeletion(w,[id(1),id(2)]),true);
assert.equal(w.PHOTOS.files.has('photos/'+id(1)+'/0'),false);
assert.equal(w.PHOTOS.files.has('photos/'+id(3)+'/0'),true);
assert.equal(w.PHOTOS.files.has('photos/'+id(4)+'/0'),true);
assert.equal(wdb.prepare("SELECT count(*) n FROM wa_preview_deletion WHERE status='deleted'").get().n,2);
let c2={phone,brand:'Fixture Shop',category:'grill-house',state:'bot',lang:'en',step:'ready',brief:{project:otherProj,previewId:id(3)}};
const partial=await removeIndividualPhoto(w,c2,'Delete logo');
assert.ok(partial.id);assert.equal(wdb.prepare('SELECT n FROM wa_demos WHERE id=?').get(partial.id).n,1);
assert.equal(w.PHOTOS.files.has('photos/'+id(3)+'/0'),false);
assert.equal(w.PHOTOS.files.has('photos/'+partial.id+'/0'),true);
assert.equal(await photoRemoval(w,c2,50),true);
assert.ok(wdb.prepare('SELECT 1 FROM wa_demos WHERE id=?').get(id(4)));
st(6,proj,phone,'Expired',now-4*86400);st(7,proj,phone,'Just expired',now-1);
assert.equal((await cleanupPreviews(w,{dry:true})).eligible,1);
assert.ok(wdb.prepare('SELECT 1 FROM wa_demos WHERE id=?').get(id(6)));
await cleanupPreviews(w);
assert.equal(wdb.prepare('SELECT 1 FROM wa_demos WHERE id=?').get(id(6)),undefined);
assert.ok(wdb.prepare('SELECT 1 FROM wa_demos WHERE id=?').get(id(7)));
console.log('WhatsApp intent, confirmation, pause/resume preservation, cross-project and cross-sender isolation, failed storage retry, partial photo deletion, grace and dry-run passed');

const db=new DatabaseSync(':memory:');db.exec(src('api/schema.sql'));
db.exec(src('api/migrations/016_outreach_metrics.sql'));
db.exec('CREATE TABLE IF NOT EXISTS editor_preview(token TEXT PRIMARY KEY, site_id TEXT, owner_id TEXT,data TEXT,expires INTEGER)');
db.exec(src('api/migrations/017_website_lifecycle.sql'));
const functions=new Function(src('api/site-lifecycle.inc.js')+'\nreturn {lifecycleFence,lifecycleSiteId,lifecycleEnqueue,lifecycleDryRun,lifecycleExpired,lifecycleRetry};')();
const env={DB:adapter(db),TRIAL_FILES:bucket(),CF_API_TOKEN:'fixture',CF_ZONE_ID:'fixture'};
const own='life-owner',sample='life-demo-owner';
db.prepare('INSERT INTO owners(id,phone,is_demo) VALUES(?,?,?)').run(own,'15551112222',0);
db.prepare('INSERT INTO owners(id,phone,is_demo) VALUES(?,?,?)').run(sample,'15551113333',1);
const site=i=>'site_'+i.toString(16).padStart(16,'0');
function add(i,{status='draft',owner=sample,prospect=1,claimed=null,published=null,expiry=now-4*86400}={}){
 db.prepare('INSERT INTO sites(id,owner_id,site_name,status,template_id,is_prospect_demo,demo_claimed_at,published_at,content) VALUES(?,?,?,?,?,?,?,?,?)').run(site(i),owner,'Synthetic '+i,status,'grill-house',prospect,claimed,published,'{}');
 db.prepare("INSERT INTO preview_tokens(token,site_id,owner_id,expires_at,created_at,purpose) VALUES(?,?,?,?,?,'demo')").run('token'+i,site(i),owner,expiry,now-20*86400);
}
add(1);add(2,{status:'published',published:now-100});add(3,{prospect:0,owner:own,claimed:now});add(4,{expiry:now-5});add(5);add(6,{expiry:now+86400});
db.prepare("INSERT INTO payments(id,site_id,reference,integration,currency,amount,purpose,status,kind) VALUES('fixture-pay',?,'fixture-ref','usd','USD',30,'publish','pending','site_plan')").run(site(5));
assert.equal((await functions.lifecycleDryRun(env)).eligible,1);
assert.equal((await functions.lifecycleDryRun(env)).protected,1);
assert.equal((await functions.lifecycleEnqueue(env,site(2),{actor:'admin',reason:'requested',prospect:true})).ok,false);
assert.equal((await functions.lifecycleEnqueue(env,site(3),{actor:'admin',reason:'requested',prospect:true})).ok,false);
assert.equal((await functions.lifecycleEnqueue(env,site(5),{actor:'admin',reason:'requested',prospect:true})).ok,false);
const source=id(44),derived=await functions.lifecycleSiteId(source);
assert.equal((await functions.lifecycleFence(env,{ids:[source],phone,brand:'Shop',template:'grill-house'})).ok,true);
assert.ok(db.prepare('SELECT 1 FROM wa_cancelled_sources WHERE site_id=?').get(derived));
const claimedDemo=id(45),existingID=await functions.lifecycleSiteId(claimedDemo);
db.prepare("INSERT INTO sites(id,owner_id,site_name,status,content) VALUES(?,?,?,'draft','{}')").run(existingID,own,'Claimed');
assert.equal((await functions.lifecycleFence(env,{ids:[claimedDemo],phone})).ok,false);
assert.equal(await functions.lifecycleExpired(env),1);
assert.equal(db.prepare('SELECT status FROM sites WHERE id=?').get(site(1)).status,'deletion_pending');
assert.equal(db.prepare('SELECT 1 FROM preview_tokens WHERE site_id=?').get(site(1)),undefined);
assert.throws(()=>db.prepare("UPDATE sites SET status='published' WHERE id=?").run(site(1)),/deletion pending/);
assert.throws(()=>db.prepare("INSERT INTO payments(id,site_id,reference,integration,currency,amount,purpose,status,kind) VALUES('race',?,'race-ref','usd','USD',30,'publish','pending','site_plan')").run(site(1)),/deletion pending/);
const obj='sites/'+site(1)+'/gallery/one.jpg',shared='sites/'+site(1)+'/gallery/shared.jpg';
env.TRIAL_FILES.files.set(obj,new Uint8Array([1]));env.TRIAL_FILES.files.set(shared,new Uint8Array([2]));
db.prepare('UPDATE sites SET content=? WHERE id=?').run(JSON.stringify({hero:'https://assets.websites.co.zw/'+shared}),site(6));
const old=globalThis.fetch;globalThis.fetch=async u=>{assert.match(String(u),/purge_cache/);return Response.json({success:true})};
try{
 db.exec("UPDATE site_lifecycle_jobs SET next_attempt=0");
 env.TRIAL_FILES.setFail(true);await functions.lifecycleRetry(env);assert.equal(db.prepare('SELECT status FROM site_lifecycle_jobs WHERE site_id=?').get(site(1)).status,'pending');
 db.exec("UPDATE site_lifecycle_jobs SET next_attempt=0");env.TRIAL_FILES.setFail(false);await functions.lifecycleRetry(env);
 assert.equal(db.prepare('SELECT status FROM site_lifecycle_jobs WHERE site_id=?').get(site(1)).status,'deleted');
 assert.equal(db.prepare('SELECT 1 FROM sites WHERE id=?').get(site(1)),undefined);
 assert.equal(env.TRIAL_FILES.files.has(obj),false);assert.equal(env.TRIAL_FILES.files.has(shared),true);
 assert.ok(db.prepare('SELECT 1 FROM sites WHERE id=?').get(site(2)));assert.ok(db.prepare('SELECT 1 FROM sites WHERE id=?').get(site(5)));
 await functions.lifecycleRetry(env);
}finally{globalThis.fetch=old;}
console.log('Main account/outreach lifecycle: atomic claim fence, owner/prospect eligibility, active/claimed/payment protection, token revocation, storage retry, shared-asset safety, expiry and idempotency passed');
