// Only this allowlist is exposed on the staging hostname.
const validSender=x=>typeof x==="string" && /^[1-9]\d{7,14}$/.test(x);
const testSender=(env,x)=>validSender(x) && (env.WA_TESTERS||"").split(",").includes(x);
const authKey=(req,key)=>key?.length>=32 && timingSafe(req.headers.get("Authorization")||"","Bearer "+key);
const noAccess=()=>waJson({error:"unauthorized"},401);

const channelWorker={
  async fetch(req,bindings) {
    const env={...bindings,CHANNEL:conversation,WA_MODE:"staging",WA_INTENT_MODEL:null,
      WA_TEST_CHECKOUT:bindings.WA_SANDBOX==="verified-test-merchant"?"enabled":"off"};
    const path=new URL(req.url).pathname;
    const sql=(q,...args)=>env.DB.prepare(q).bind(...args);
    try {
      if(path==="/paynow/result" && req.method==="POST" && env.WA_TEST_CHECKOUT==="enabled")
        return env.PAYMENTS_WORKER.fetch(req);
      if(path==="/health") return waJson({stage:true,version:2,live:false,db:(await sql("SELECT count(*) n FROM wa_threads WHERE 0=? ",1).first()).n===0});
      if(path==="/inbox" && req.method==="GET") return new Response(inboxPage,{headers:{"content-type":"text/html;charset=UTF-8","Content-Security-Policy":"default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';connect-src 'self';frame-ancestors 'none';base-uri 'none'"}});
      if(path==="/staff/timer") {
        if(!authKey(req,env.STAFF_KEY)) return noAccess();
        if(!["POST","GET","DELETE"].includes(req.method)) return waJson({error:"method"},405);
        const timer=env.TIMER.get(env.TIMER.idFromName("wa-staging"));
        return timer.fetch("https://timer/",{method:req.method});
      }
      if(path==="/staff") {
        if(!authKey(req,env.STAFF_KEY)) return noAccess();
        return await staff(req,env,sql);
      }
      if(path!=="/integration/whatsapp/v2") return waJson({error:"missing"},404);
      if(!authKey(req,env.WA_KEY)) return noAccess();
      if(req.method!=="POST") return waJson({error:"method"},405);
      if(!req.headers.get("content-type")?.startsWith("application/json")) return waJson({error:"json"},415);
      if(Number(req.headers.get("content-length"))>65536) return waJson({error:"too_large"},413);
      const raw=await req.text();
      if(raw.length>65536) return waJson({error:"too_large"},413);
      const change=JSON.parse(raw);
      if(!env.WA_PHONE_ID || change?.metadata?.phone_number_id!==env.WA_PHONE_ID ||
        change.field!=="messages" || change.messaging_product!=="whatsapp") return waJson({error:"wrong_channel"},403);
      if(!change.messages && Array.isArray(change.statuses)) return waJson({results:[]});
      if(!Array.isArray(change.messages) || !change.messages.length || change.messages.length>10) return waJson({error:"messages"},400);
      for (const m of change.messages) {
        if(!testSender(env,m?.from) || !Array.isArray(change.contacts) || !change.contacts.some(c=>c?.wa_id===m.from))
          return waJson({error:"sender"},403);
        if(typeof m.id!=="string" || !/^wamid\.[A-Za-z0-9+/=_-]{5,240}$/.test(m.id) ||
           !/^\d{10}$/.test(m.timestamp) || Math.abs(nowSec()-Number(m.timestamp))>300 ||
           !(m.type==="text" && typeof m.text?.body==="string" && m.text.body.trim() && m.text.body.length<=1500 ||
             m.type==="image" && /^\d{1,32}$/.test(m.image?.id) && /^[a-zA-Z0-9+/]{43}=$/.test(m.image.sha256)))
          return waJson({error:"invalid_or_stale"},400);
      }
      return await waProcess(env,sql,{entry:[{changes:[{field:"messages",value:change}]}]});
    } catch(e) {
      return waJson({error:e instanceof SyntaxError?"invalid":"unavailable"},e instanceof SyntaxError?400:503);
    }
  },
  async scheduled(_event,env) {
    await sendReceipts(env);
    await env.DB.prepare("UPDATE wa_threads SET paused=1,reason='interrupted',busy=NULL WHERE busy IS NOT NULL AND updated<unixepoch()-1800").run();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM wa_events WHERE received<unixepoch()-604800"),
      env.DB.prepare("DELETE FROM wa_inbox WHERE created<unixepoch()-604800"),
      env.DB.prepare("UPDATE wa_threads SET state='{}',owner_id=NULL,valid_until=NULL WHERE busy IS NULL AND valid_until<unixepoch()")
    ]);
  }
};

async function sendMeta(env,to,text) {
  if(!testSender(env,to) || !env.WA_SEND_TOKEN || !/^v\d+\.0$/.test(env.WA_GRAPH_VERSION)) return "disabled";
  try {
    const r=await fetch("https://graph.facebook.com/"+env.WA_GRAPH_VERSION+"/"+env.WA_PHONE_ID+"/messages",{
      method:"POST",redirect:"error",headers:{"Content-Type":"application/json",Authorization:"Bearer "+env.WA_SEND_TOKEN},
      body:JSON.stringify({messaging_product:"whatsapp",to,type:"text",text:{body:text,preview_url:false}})
    });
    return r.ok && (await r.json()).messages?.[0]?.id?"accepted":"rejected";
  } catch {return "unknown";}
}

async function sendReceipts(env) {
  if(!env.WA_SEND_TOKEN) return;
  const pending=await env.DB.prepare(`SELECT r.reference,r.sender,p.kind,s.site_name
    FROM wa_receipts r JOIN payments p ON p.reference=r.reference JOIN sites s ON s.id=p.site_id
    JOIN wa_threads t ON t.sender=r.sender AND t.owner_id=s.owner_id
    WHERE r.sent IS NULL AND r.claimed IS NULL AND p.status='paid' AND t.paused=0
      AND t.valid_until>unixepoch() AND r.created>unixepoch()-82800 AND
      ((p.kind='site_plan' AND s.status='published' AND s.expires_at>unixepoch()) OR
       (p.kind='addon' AND EXISTS(SELECT 1 FROM addons WHERE site_id=s.id AND addon_type='bookings' AND status='active' AND tier=p.addon_tier AND expires_at>unixepoch()))) LIMIT 10`).all();
  for(const row of pending.results) {
    const claim=await env.DB.prepare("UPDATE wa_receipts SET claimed=unixepoch() WHERE reference=? AND claimed IS NULL AND sent IS NULL").bind(row.reference).run();
    if(!claim.meta.changes) continue;
    const status=await sendMeta(env,row.sender,"Staging payment verified for "+row.site_name+". "+(row.kind==="addon"?"Bookings active.":"Website active."));
    if(status==="accepted") await env.DB.prepare("UPDATE wa_receipts SET sent=unixepoch() WHERE reference=?").bind(row.reference).run();
    else await env.DB.prepare("UPDATE wa_threads SET paused=1,reason='receipt_failed' WHERE sender=?").bind(row.sender).run();
  }
}

async function staff(req,env,sql) {
  if(req.method==="GET") {
    const sender=new URL(req.url).searchParams.get("sender");
    if(!sender) return waJson((await env.DB.prepare("SELECT sender,paused,reason,updated FROM wa_threads ORDER BY paused DESC,updated DESC LIMIT 100").all()).results);
    if(!testSender(env,sender)) return noAccess();
    return waJson((await sql("SELECT direction,body,delivery FROM wa_inbox WHERE sender=? ORDER BY rowid DESC LIMIT 100",sender).all()).results.reverse());
  }
  if(req.method!=="POST") return waJson({error:"method"},405);
  const {sender,action,body,id}=await req.json();
  if(!testSender(env,sender)) return noAccess();
  if(["take","resume"].includes(action)) {
    const r=await sql("UPDATE wa_threads SET paused=?,reason=?,state='{}',updated=unixepoch() WHERE sender=? AND busy IS NULL",
      action==="take"?1:0,action==="take"?"staff":null,sender).run();
    return waJson({ok:!!r.meta.changes},r.meta.changes?200:409);
  }
  if(action!=="send" || typeof body!=="string" || !body.trim() || body.length>1500 || !/^[a-f0-9-]{36}$/.test(id)) return waJson({error:"invalid"},400);
  if(!env.WA_SEND_TOKEN) return waJson({error:"sender_disabled"},503);
  const lock=await sql("UPDATE wa_threads SET busy=?,updated=unixepoch() WHERE sender=? AND paused=1 AND busy IS NULL AND updated>unixepoch()-86400",id,sender).run();
  if(!lock.meta.changes) return waJson({error:"takeover_required"},409);
  try {
    const added=await sql("INSERT OR IGNORE INTO wa_inbox(id,sender,direction,body,delivery) VALUES (?,?,'staff',?,'sending')",id,sender,body).run();
    if(!added.meta.changes) return waJson({error:"duplicate"},409);
    const delivery=await sendMeta(env,sender,body);
    await sql("UPDATE wa_inbox SET delivery=? WHERE id=?",delivery,id).run();
    return waJson({delivery},delivery==="accepted"?200:502);
  } finally {await sql("UPDATE wa_threads SET busy=NULL WHERE sender=? AND busy=?",sender,id).run();}
}

const inboxPage=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Websites Zimbabwe | Support</title><style>body{margin:5vh auto;width:min(92%,760px);font:17px system-ui;color:#132e31}input,select,button{padding:12px;margin:4px;border:1px solid #aaa;border-radius:8px}button{background:#095742;color:white;cursor:pointer}pre{white-space:pre-wrap;background:#eef6f3;padding:20px;min-height:140px}</style>
<h1>WhatsApp support · Staging</h1><input type=password id=key placeholder="Staff key" autocomplete=off><button onclick="load()">Refresh</button>
<p><select id=list onchange="historyView()"></select><button onclick="act('take')">Take over</button><button onclick="act('resume')">Resume bot</button></p>
<pre id=log>Sign in to view messages received during takeover.</pre><input id=msg placeholder="Write a reply"><button onclick="act('send')">Send</button><p id=result></p>
<script>
async function api(path,data){const r=await fetch('/staff'+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+key.value},body:JSON.stringify(data)});return r.json()}
async function load(){let rows=await api('');list.replaceChildren();log.textContent='';if(!Array.isArray(rows)){result.textContent=rows.error;return}for(let r of rows)list.add(new Option(r.sender+' · '+(r.paused?r.reason:'bot'),r.sender));await historyView()}
async function historyView(){if(!list.value)return;let rows=await api('?sender='+list.value);log.textContent=Array.isArray(rows)?rows.map(r=>r.direction+' · '+r.body+' '+(r.delivery||'')).join('\\n'):rows.error}
async function act(action){const r=await api('',{sender:list.value,action,body:msg.value,id:crypto.randomUUID()});result.textContent=JSON.stringify(r);if(r.delivery==='accepted')msg.value='';await historyView()}
</script>`;

const say=(reply,data={})=>({reply,data});
function language(s,text){
  if(/\b(ndinoda|ndiri|mhoro|makadii|mari|chii|ndibatsire|zita|chiShona|mifananidzo|mutengo|munhu|bhizinesi|hongu)\b/i.test(text)) s.lang="sn";
  if(/\b(sawubona|salibonani|ngifuna|ngidinga|malini|ibhizimusi|ibizo|izithombe|umuntu|ndebele|isindebele|yebo)\b/i.test(text)) s.lang="nd";
  if(/\b(english|hello|hi)\b/i.test(text)) s.lang="en";
  return (en,sn,nd)=>s.lang==="sn"?sn:s.lang==="nd"?nd:en;
}

async function infer(env,text) {
  if(!env.AI || !text || /@|\d{5}|https?:/i.test(text)) return "";
  try {
    const r=await env.AI.run("@cf/meta/llama-3.1-8b-instruct",{max_tokens:12,temperature:0,
      messages:[{role:"system",content:"Classify the English, Shona or Ndebele request into a single action. Allowed: prices, status, preview, sites, publish, renew, basic, pro, human, photos, start, unknown. No arguments or answers."},{role:"user",content:text.slice(0,300)}]});
    const word=r.response.trim().toLowerCase();
    return /^(prices|status|preview|sites|publish|renew|basic|pro|human|photos|start)$/.test(word)?word:"";
  } catch {return "";}
}

async function conversation(env,sql,t,s,msg) {
  const text=msg.text?.body?.trim()||"", lower=text.toLowerCase();
  const tr=language(s,text);
  const run=body=>waCommand({...env,WA_RATE_KEY:t.sender},sql,t,s,{type:"text",text:{body}});
  if (s.pending && !/^(?:yes|i confirm|confirm(?: [a-f0-9]{10})?|approve|hongu|ndabvuma|yebo|ngiyavuma)[ .!]*$/i.test(text)) delete s.pending;
  if(/\b(human|agent|someone|support person|munhu|umuntu|mushandi|isisebenzi)\b/i.test(text)) return run("human");
  const price=async()=>{
    const p=(await run("prices")).data;
    return say(tr("Annual website prices","Mari yegore","Imali yomnyaka")+" · Starter USD "+p.usd.starter+" (.co.zw), Pro USD "+p.usd.pro+" (.com). "+
      tr("Bookings per month","Kubhu­ka pamwedzi","Ukubhuka ngenyanga")+" · Basic USD "+p.bookings_usd.basic+", Pro USD "+p.bookings_usd.pro+
      (t.owner_id?"":"\n"+emailPrompt),p);
  };
  const emailPrompt=tr("What email should I send your sign-in code to?","Ndotumira kodhi yekupinda kukero ipi yeemail?","Ngithumele ikhodi yokungena kuyiphi i-imeyili?");
  const namePrompt=tr("What is your business called?","Bhizinesi renyu rinonzi ani?","Ibizo lebhizimusi lenu ngubani?");
  const descriptionPrompt=tr("What do you sell or offer?","Munotengesa kana kuita chii?","Lithengisa kumbe lenzani?");
  const cityPrompt=tr("Which town or area do you serve?","Munoshandira kupi?","Lisebenzela ngaphi?");
  if(/\b(prices?|cost|how much|packages?|mutengo|marii|mari|malini|kubiza)\b/i.test(text)) return price();
  if(lower==="unlink" || /disconnect my account/i.test(text)) return run("unlink");
  if(!t.owner_id) {
    const email=text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)?.[0];
    if(email) {
      if(!env.RESEND_API_KEY) return say(tr("Staging email delivery is not configured.","Email yekuyedza haisati yagadzirirwa.","I-imeyili yokuhlola ayikalungiswa."));
      delete s.email;
      const linked=await run("link "+email);
      if(!s.email || s.email!==email.toLowerCase()) return linked;
      return say(tr("Enter the six digits sent to your email.","Isai manhamba matanhatu atumirwa kuemail yenyu.","Fakani amadijithi ayisithupha athunyelwe ku-imeyili yenu."));
    }
    if(s.email && /^\d{6}$/.test(text)) {
      const out=await run(text);
      if(s.email) return out;
      const row=await sql("SELECT owner_id FROM wa_threads WHERE sender=?",t.sender).first();
      if(!row?.owner_id) return out;
      t.owner_id=row.owner_id;
      const {data}=await run("sites");
      if(data.sites.length) {s.step="choose";return say(tr("Which website?","Ndeipi webhusaiti?","Yiphi iwebhusayithi?")+" "+data.sites.map(x=>x.site_name).join(", "));}
      s.step="name";
      return say(namePrompt);
    }
    if(!s.email && env.DIRECT_SALES==="pilot"){
      const answer=await publicSales(env,s,text,tr);
      if(answer) return answer;
    }
    if(text.length>15 && await infer(env,text)==="prices") return price();
    return say(emailPrompt);
  }
  if(s.pending && /^(?:yes|i confirm|confirm|approve|hongu|ndabvuma|yebo|ngiyavuma)[ .!]*$/i.test(text))
    return run("confirm "+s.pending.code);

  if(/^(no|cancel|kwete|hatshi|hayibo|stop)$/i.test(text)) {delete s.step;delete s.replace;delete s.photoAction;return run("cancel");}
  if(/^confirm [a-f0-9]{10}$/i.test(text)) return run(text);
  if(s.site && (msg.type==="image" || /\b(photo(?:s|graph)?|picture[s]?|images?|logo|gallery|mifananidzo|mufananidzo|izithombe|isithombe)\b/i.test(text))) return photos(env,sql,t,s,msg,tr);
  if(/\b(status|payment|paid|subscription|ndabhadhara|ngibhadalele)\b/i.test(text) && s.site) {
    const out=await run("status");
    if(out.data?.status==="published") out.reply+=" "+env.RENDER_BASE+"/site/"+s.site;
    return out;
  }
  if(/\b(preview|show me|demo|tarisa|ndiratidze|ngibonise)\b/i.test(text) && s.site) return run("preview");
  if(/\b(my sites|my websites|sites)\b/i.test(text) || s.step==="choose") {
    const list=await run("sites");
    const selected=list.data.sites.find(x=>x.site_name.toLowerCase()===lower || x.id===text);
    if(!selected){s.step="choose";return say(list.data.sites.map(x=>x.site_name).join(", ")+"?");}
    delete s.step;
    return run("use "+selected.id);
  }
  if(/\b(new website|new site|start over)\b/i.test(text)){s.step="name";return say(namePrompt);}
  if(s.step==="name" || (!s.site && !s.step)) {
    if(!s.step){
      const existing=await run("sites");
      if(existing.data.sites.length){s.step="choose";return say(existing.data.sites.map(x=>x.site_name).join(", ")+"?");}
      s.step="name";return say(namePrompt);
    }
    const name=text.replace(/^(?:my business is called|we are|it.s called|it is called|rinonzi|inonzi|libizwa)\s+/i,"");
    if(!name || name.length>120 || /[<>]/.test(name)) return say(namePrompt);
    if(/\b(photos?|gallery|pictures?)\b/i.test(name)) return say(namePrompt);
    const result=await run("new "+name);
    if(s.brief?.business_name!==name) return result;
    s.step="description";
    return say(descriptionPrompt);
  }
  if(s.step==="description") {
    if(!text || text.length>220 || /[<>]/.test(text)) return say(descriptionPrompt);
    s.description=text;s.step="city";return say(cityPrompt);
  }
  if(s.step==="city") {
    if(!text || text.length>65 || /[<>]/.test(text)) return say(cityPrompt);
    s.brief.city=text;
    const rec=await run("business "+s.description+" in "+text);
    if(!s.template) return rec;
    s.step="plan";
    return say(tr("I suggest","Ndinokurudzira","Ngicebisa")+" "+s.template+". "+(await price()).reply+"\n"+tr("Which plan would you like for the free preview, Starter or Pro?","Munoda Starter kana Pro kuti muone muenzaniso mahara?","Lifuna iStarter kumbe iPro ukuze libone isibonelo samahhala?"));
  }
  if(s.step==="plan") {
    const plan=/\b(pro|second|yechipiri|yesibili)\b/i.test(text)?"pro":/\b(starter|first|cheapest|yekutanga|yokuqala)\b/i.test(text)?"starter":null;
    if(!plan)return say("Starter / Pro?");
    const created=await run("create "+plan);
    if(!created.data.site_id) return created;
    delete s.step;
    const gen=await run("generate");
    if(!gen.reply?.startsWith("Generated")) return gen;
    const demo=await run("preview");
    return say(tr("Your private demo is ready. Send photos or tell me what to change.","Muenzaniso wenyu wagadzirira. Tumirai mifananidzo kana kundiudza zvekuchinja.","Isibonelo senu sesilungile. Thumelani izithombe kumbe lingitshele engikutshintshayo.")+"\n"+demo.reply,demo.data);
  }
  if(/\b(regenerate|generate again|write again|nyora zvakare|bhala futhi)\b/i.test(text)) return run("generate");
  const edit=text.match(/(?:tagline|slogan|about|tsananguro|incazelo)\s*(?:to|:|ithi|kuti)?\s+(.+)/i);
  if(edit && !/[<>]/.test(edit[1]))return run("edit "+(/about|tsananguro|incazelo/i.test(text)?"about":"tagline")+" "+edit[1]);
  const domain=lower.match(/\b([a-z0-9-]{2,63})\.(co\.zw|com)\b/);
  if(domain) return run(/register|nyoresa|bhalisa/i.test(text)?"register "+domain[1]:"check "+domain[0]);
  if(/\b(renew|vandudza|vuselela)\b/i.test(text)) return run("renew");
  if(/booking/i.test(text)) return run(/pro\b/i.test(text)?"bookings pro":"bookings basic");
  if(/\b(publish|go live|pay now|bhadhara|bhadala)\b/i.test(text)) return run("publish");
  const tool=await infer(env,text);
  if(tool==="prices") return price();
  if(tool==="photos") return photos(env,sql,t,s,msg,tr);
  if(tool==="basic" || tool==="pro") return run("bookings "+tool);
  if(tool && tool!=="start") return run(tool);
  return say(tr("Would you like to see your website, change its slogan or speak to someone?","Munoda kuona webhusaiti, kuchinja slogan kana kutaura nemunhu?","Lifuna ukubona iwebhusayithi, ukutshintsha isilogeni kumbe ukukhuluma lomuntu?"));
}

async function photos(env,sql,t,s,msg,tr) {
  const site=await sql("SELECT id,status FROM sites WHERE id=? AND owner_id=?",s.site,t.owner_id).first();
  if(!site || site.status!=="draft") return say("Photos can only be edited on a draft.");
  const text=String(msg.image?.caption||msg.text?.body||"").trim().slice(0,90);
  const rows=(await sql("SELECT id,label,role FROM wa_photos WHERE site_id=? ORDER BY rowid",site.id).all()).results;
  const list=()=>say(rows.map((r,i)=>(i+1)+". "+r.role+" · "+r.label).join("\n") ||
    tr("Send a photo with a caption.","Tumirai mufananidzo une zita.","Thumelani isithombe esilebizo."));
  const n=Number(text.match(/\b(\d{1,2})\b/)?.[1]);
  const named=rows.filter(r=>text.toLowerCase().includes(r.label.toLowerCase()));
  const old=n?rows[n-1]:named.length===1?named[0]:null;
  async function remove(row) {
    const removed=await sql("DELETE FROM wa_photos WHERE id=? AND site_id=? AND EXISTS(SELECT 1 FROM sites WHERE id=? AND owner_id=? AND status='draft')",row.id,site.id,site.id,t.owner_id).run();
    if(removed.meta.changes) await env.ASSETS.delete("sites/"+site.id+"/wa/"+row.id);
  }
  if(msg.type!=="image") {
    if(!old) return list();
    if(/remove|delete|bvisa|susa/i.test(text)){
      await remove(old);
      return say(tr("Photo removed.","Mufananidzo wabviswa.","Isithombe sisusiwe."));
    }
    if(/replace|change|tsiva|tshintsha/i.test(text)){
      s.replace=old.id;return say(tr("Send the replacement.","Tumirai mumwe mufananidzo.","Thumelani esinye isithombe."));
    }
    return list();
  }
  if(!env.WA_MEDIA_TOKEN) return say("Image downloads are disabled in staging.");
  if(!/^\d+$/.test(msg.image.id)) return list();
  const kind=/logo/i.test(text)?"logo":/product|chigadzirwa|impahla/i.test(text)?"product":
    /service|basa|umsebenzi/i.test(text)?"service":/business|shop|bhizinesi|ibhizimusi/i.test(text)?"business":"gallery";
  const replacement=s.replace?rows.find(r=>r.id===s.replace):kind==="logo"?rows.find(r=>r.role==="logo"):null;
  if(rows.length>=20 && !replacement) return say("20 photos maximum. Choose one to replace.");
  const file=await waMedia(env,{media:msg.image.id,hash:msg.image.sha256});
  const id=uid(),key="sites/"+site.id+"/wa/"+id;
  const role=replacement?.role||kind;
  const label=text.replace(/[<>\r\n]/g,"").trim()||replacement?.label||role;
  await env.ASSETS.put(key,file.bytes,{httpMetadata:{contentType:file.type,cacheControl:"private,no-store"}});
  try {
    const saved=replacement?await sql("UPDATE wa_photos SET id=?,label=? WHERE id=? AND site_id=? AND EXISTS(SELECT 1 FROM sites WHERE id=? AND owner_id=? AND status='draft')",
      id,label,replacement.id,site.id,site.id,t.owner_id).run():await sql("INSERT INTO wa_photos(id,site_id,role,label) SELECT ?,id,?,? FROM sites WHERE id=? AND owner_id=? AND status='draft'",id,role,label,site.id,t.owner_id).run();
    if(!saved.meta.changes) throw Error();
  } catch(err){await env.ASSETS.delete(key);throw err;}
  if(replacement) await env.ASSETS.delete("sites/"+site.id+"/wa/"+replacement.id);
  delete s.replace;
  return say(tr("Saved photo","Mufananidzo wachengetwa","Isithombe sigciniwe")+" · "+role+" · "+label);
}

export default channelWorker;

// The account has no available cron slots. Store only the timer and its
// last outcome here. Business data and settlement stay in D1 and Payments.
export class StageTimer {
  constructor(state,env){this.storage=state.storage;this.env=env;}
  async fetch(request) {
    if(request.method==="POST") {
      await this.storage.put("active",true);
      if(!await this.storage.getAlarm()) await this.storage.setAlarm(Date.now()+2000);
    } else if(request.method==="DELETE"){
      await this.storage.put("active",false);
      await this.storage.deleteAlarm();
    }
    return waJson({next:await this.storage.getAlarm(),last:await this.storage.get("last")});
  }
  async alarm(){
    if(!await this.storage.get("active")) return;
    await this.storage.setAlarm(Date.now()+300000);
    try {
      const result=await this.env.RECONCILER.reconcile();
      await channelWorker.scheduled({},this.env);
      await this.storage.put("last",{at:Date.now(),ok:true,checked:result.checked});
    } catch {
      await this.storage.put("last",{at:Date.now(),ok:false});
    }
  }
}

// Public sales only. No account reads or model-written links.
async function publicSales(env,s,text,tr) {
  const demo='https://www.websites.co.zw/';
  if (/^(hi|hello|hey|good (morning|afternoon|evening)|mhoro|makadii|salibonani|sawubona)[!. ]*$/i.test(text)) {
    s.sales=true;
    return say(tr("Hi! I’m the Websites Zimbabwe AI assistant. What kind of business is your website for? I can show examples or explain prices.",
      "Mhoro! Ndiri mubatsiri weAI weWebsites Zimbabwe. Munoita bhizinesi rei? Ndinogona kukuratidzai mienzaniso kana mitengo.",
      "Salibonani! Ngingumsizi we-AI weWebsites Zimbabwe. Lenza ibhizimusi lani? Ngingalitshengisa izibonelo kumbe intengo."));
  }
  if(!text || /@|\d{5}|https?:|\b(login|sign in|account|link|otp|publish|renew|payment|status|stop)\b/i.test(text)) return;
  const options=[
    ['salon',/salon|spa\b|hairdress|beauty/i,'Salon / Spa'],
    ['restaurant',/restaurant|catering|bakery|cafe|food/i,'Restaurant'],
    ['retail',/retail|shop|store|boutique/i,'General / Other']
  ];
  let match=options.find(([,pattern])=>pattern.test(text));
  const example=/\b(demo|examples?|samples?|preview|ndiratidze|ngibonise)\b/i.test(text);
  if(!match && s.sales && !example && env.AI && text.length<240){
    try {
      const result=await env.AI.run('@cf/meta/llama-3.1-8b-instruct',{max_tokens:8,temperature:0,
        messages:[{role:'system',content:'Classify business type. Reply only salon, restaurant, retail or unknown.'},{role:'user',content:text}]});
      match=options.find(([id])=>id===result.response?.trim().toLowerCase());
    } catch {}
  }
  if(!match && !example && !s.sales) return;
  const category=match?.[2]||s.category;
  if(category) s.category=category;
  delete s.sales;
  const intro=category?tr('Try this business category','Edzai chikamu ichi','Zamani isigaba lesi')+' · '+category+'\n':'';
  return say(intro+tr('Explore the website preview here. Would you like prices or help creating your own site?',
    'Onai muenzaniso pano. Munoda mitengo here kana rubatsiro rwekugadzira webhusaiti?',
    'Bonani isibonelo lapha. Lifuna intengo kumbe uncedo lokwakha iwebhusayithi?')+'\n'+demo);
}
