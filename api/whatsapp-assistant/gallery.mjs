import {origin,path,meta} from './meta.mjs';
import {catalog,preview,loadBrief,respond} from './sales.mjs';
import {thumbnail} from './thumbnail.mjs';

const prefix=path+'/demo/';
const urlFor=id=>origin+prefix+id;
const uuid=()=>crypto.randomUUID().replaceAll('-','');
const sql=(e,q,...v)=>e.DB.prepare(q).bind(...v);
const lang=(c,en,sn,nd)=>c.lang==='sn'?sn:c.lang==='nd'?nd:en;
const reply=(output,model='media')=>({output,model});
const limit=6, bytesLimit=5*1024*1024;
const use=/^(?:(?:please )?(?:use|include|add|show) (?:my |these |the )?(?:images?|photos?|pictures?|pics?)(?: (?:in|on|for) (?:the |my )?(?:demo|preview))?|use them|shandisa mapikicha|sebenzisa imifanekiso)[.! ]*$/i;
const forget=/^(?:delete|remove|clear|forget) (?:my |all )?(photos?|images?|pictures?|pics?)[.! ]*$/i;
const badPhoto=c=>lang(c,'Please resend as a JPG or PNG photo up to 5 MB each, using the WhatsApp photo option.','Tumirai mufananidzo weJPG kana PNG usingapfuuri 5 MB.','Thumelani umfanekiso weJPG kumbe PNG ongadluli 5 MB.');
export function mediaRow(e,m){
 const a=m.type==='image'?m.image:null;
 if(!a||!/^\d{1,28}$/.test(a.id)||!(/^[A-Za-z0-9+/]{43}=$|^[a-f0-9]{64}$/i.test(a.sha256)))return null;
 return sql(e,"INSERT OR IGNORE INTO wa_media(mid,phone,media,digest,ts) SELECT ?,?,?,?,? WHERE changes()=1",m.id,m.from,String(a.id),a.sha256,+m.timestamp);
}
async function notice(e,c,m){
 const ok=m.kind==='image'&&await sql(e,"UPDATE wa_media SET state='pending' WHERE mid=? AND phone=? RETURNING mid",m.mid,c.phone).first();
 const recent=await sql(e,"SELECT 1 FROM turns WHERE phone=? AND kind IN ('image','media') AND seq<? AND ts>? AND status='accepted' AND seq>COALESCE((SELECT MAX(seq) FROM turns x WHERE x.phone=turns.phone AND x.kind='text' AND x.seq<?),0) ORDER BY seq DESC LIMIT 1",c.phone,m.seq,m.ts-60,m.seq).first();
 if(recent)return reply('');
 if(m.kind!=='image')return reply(lang(c,'I can use photos for a demo. For voice notes or documents, please describe what you need in text or ask for a person.','Tumirai mapikicha kana kunyora zvamunoda.','Thumelani imifanekiso kumbe libhale elikufunayo.'));
 if(!ok)return reply(badPhoto(c));
 const next=c.brand&&c.category?'':' First tell me the business type and public name.';
 return reply(lang(c,'Photo received. Send up to 6 photos you have permission to use.'+next+' When finished, reply USE PHOTOS. Anyone with the link can see them for 24 hours. DELETE PHOTOS removes them from the demo.',
 'Mufananidzo wasvika. Tumirai mapikicha anosvika 6 amunobvumidzwa kushandisa. Tumirai USE PHOTOS kana mapedza. Vane link vanoaona kwemaawa 24. DELETE PHOTOS inoabvisa.',
 'Umfanekiso ufikile. Thumelani imifanekiso engafika ku-6 elivunyelwe ukuyisebenzisa. Thumelani USE PHOTOS nxa seliqedile. Abalelinki bazayibona okwamahola angu-24. DELETE PHOTOS iyayisusa.'));
}
function matches(hash,digest){
 if(/^[a-f0-9]{64}$/i.test(digest))return Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('')===digest.toLowerCase();
 return btoa(String.fromCharCode(...hash))===digest;
}
// Remove embedded GPS, camera data, thumbnails and comments before sharing.
// Accept only bounded camera images. Never serve the source original.
export function sanitize(a,png){
 const view=new DataView(a.buffer,a.byteOffset,a.length);
 const valid=(w,h)=>{if(!w||!h||w>10000||h>10000||w*h>25000000)throw Error('dimensions')};
 let p=0,write=0;
 const keep=end=>{if(end>a.length||end<=p)throw Error('structure');a.copyWithin(write,p,end);write+=end-p;p=end};
 if(png){
  if(view.getUint32(0)!==0x89504e47||view.getUint32(4)!==0x0d0a1a0a)throw Error('signature');
  keep(8);let data=false;
  while(p+12<=a.length){
   const type=String.fromCharCode(...a.subarray(p+4,p+8));
   const end=p+12+view.getUint32(p);
   if(p===8){if(type!=='IHDR'||end!==33)throw Error('header');valid(view.getUint32(p+8),view.getUint32(p+12))}
   if(type==='IDAT')data=true;
   if(['IHDR','PLTE','IDAT','tRNS','IEND'].includes(type))keep(end);else p=end;
   if(type==='IEND'&&data)return a.slice(0,write);
  }
 }else{
  if(view.getUint16(0)!==0xffd8)throw Error('signature');
  keep(2);let dimensions=false;
  while(p+4<=a.length){
   if(a[p]!==255)throw Error('marker');
   const mark=a[p+1],end=p+2+view.getUint16(p+2);
   if(mark===0xda&&dimensions){
    const start=p;let i=end;while(i+1<a.length&&(a[i]!==255||a[i+1]!==217))i++;
    if(i+1>=a.length||i<=start)throw Error('end');
    keep(i+2);return a.slice(0,write);
   }
   if([192,193,194].includes(mark)){valid(view.getUint16(p+7),view.getUint16(p+5));dimensions=true}
   if((mark>=225&&mark<=239)||mark===254)p=end;else keep(end);
  }
 }
 throw Error('incomplete');
}
async function download(e,row,key,signal){
 const info=await meta(e,row.media+'?phone_number_id='+e.PHONE_ID,undefined,undefined,signal);
 if(String(info.id)!==row.media||!['image/jpeg','image/png'].includes(info.mime_type)||
  !Number.isInteger(info.file_size)||info.file_size<10||info.file_size>bytesLimit)throw Error('metadata');
 const url=new URL(info.url);
 if(url.origin!=='https://lookaside.fbsbx.com'||url.username||url.password||!url.pathname.startsWith('/whatsapp_business/'))throw Error('host');
 const r=await fetch(url,{headers:{Authorization:'Bearer '+e.WHATSAPP_ACCESS_TOKEN},redirect:'manual',signal});
 if(!r.ok||!r.body||Number(r.headers.get('content-length'))>bytesLimit)throw Error('download');
 const a=new Uint8Array(info.file_size);let i=0;
 for await(const chunk of r.body){a.set(chunk,i);i+=chunk.length}
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',a));
 if(i!==a.length||!matches(hash,row.digest)||info.sha256&&!matches(hash,info.sha256))throw Error('digest');
 const bytes=sanitize(a,info.mime_type==='image/png');
 await e.PHOTOS.put(key,bytes,{httpMetadata:{contentType:info.mime_type,cacheControl:'private, no-store'}});
}
async function clear(e,phone,seq){
 const [,removed]=await e.DB.batch([sql(e,"DELETE FROM wa_media WHERE phone=? AND mid IN (SELECT mid FROM turns WHERE phone=? AND seq<=?)",phone,phone,seq),sql(e,'DELETE FROM wa_demos WHERE phone=? AND n>0 RETURNING id,n',phone)]);
 for(const {id,n} of removed.results)await e.PHOTOS.delete(Array.from({length:n},(_,i)=>'photos/'+id+'/'+i)).catch(()=>{});
}
const expiry=()=>Math.floor(Date.now()/1000)+86400;
async function include(e,c,m){
 const pending=(await sql(e,"SELECT a.* FROM wa_media a JOIN turns t ON t.mid=a.mid WHERE a.phone=? AND a.ts>unixepoch()-86400 AND t.seq<? AND a.state='pending' ORDER BY t.seq LIMIT 60",c.phone,m.seq).all()).results;
 if(!pending.length)return reply(lang(c,'Please send the photos here first, then reply USE PHOTOS.','Tumirai mapikicha kutanga, mozoti USE PHOTOS.','Thumelani imifanekiso kuqala beselisithi USE PHOTOS.'));
 if(!c.brand||!c.category){
  if(c.category)c.step='name';else c.step='category';
  return reply(lang(c,(c.category?'What’s the public business name?':'What type of business is this for?')+' I’ll keep the photos waiting. Reply USE PHOTOS after the named preview.',
   'Tumirai zita nerudzi rwebhizinesi, mozoti USE PHOTOS.','Thumelani ibizo lomhlobo webhizimusi, beselisithi USE PHOTOS.'));
 }
 const rows=[...new Map(pending.map(a=>[a.digest,a])).values()].slice(0,limit);
 const id=uuid(),signal=AbortSignal.timeout(14000),keys=rows.map((_,i)=>'photos/'+id+'/'+i);
 let n=0;
 for(let i=0;i<rows.length&&!signal.aborted;i+=2){
  const batch=rows.slice(i,i+2);
  const result=await Promise.allSettled(batch.map((r,j)=>download(e,r,keys[i+j],signal)));
  n+=result.filter(v=>v.status==='fulfilled').length;
  if(n<i+batch.length)break;
 }
 if(n!==rows.length){
  await e.PHOTOS.delete(keys).catch(()=>{});
  return reply(lang(c,'I couldn’t load the full set. No photos were shared. Try USE PHOTOS again, or send DELETE PHOTOS and resend JPG or PNG photos up to 5 MB each.',
  'Handina kukwanisa kuisa mapikicha. Edzai USE PHOTOS zvakare.','Imifanekiso kayingenanga. Zamani USE PHOTOS futhi.'),'photo_error');
 }
 await e.DB.batch([sql(e,'INSERT INTO wa_demos VALUES(?,?,?,?,?,?)',id,c.phone,c.brand,c.category,n,expiry()),
  sql(e,"DELETE FROM wa_media WHERE phone=? AND state='pending'",c.phone)]);
 c.brief.photos='ready';c.step='ready';
 const message=lang(c,c.brand+' • '+n+(n===1?' photo':' photos')+' included. Anyone with the link can see this demo for 24 hours. Other details are examples. DELETE PHOTOS revokes access.'+(pending.length>limit?' I used up to 6 different photos.':'')+'\n\nWould you like to start a free 14-day trial?',
 c.brand+' • Mapikicha '+n+' ari mudemo kwemaawa 24. DELETE PHOTOS inoabvisa. Munoda kuedza mahara kwemazuva 14 here?',
 c.brand+' • Imifanekiso '+n+' ikudemo okwamahola angu-24. DELETE PHOTOS iyayisusa. Lifuna ukuzama amahala okwamalanga angu-14?');
 return card(c,id,message);
}
function card(c,id,message){
 const url=urlFor(id);
 return {output:message+'\n'+url,model:'card',card:{url,message,button:lang(c,'View website','Onai website','Bona iwebhusayithi')}};
}
export async function prepare(e,c,m,history){
 loadBrief(c);
 const oldBrand=c.brand,oldCategory=c.category;
 if(m.kind==='text'&&forget.test(m.input)){
  await clear(e,c.phone,m.seq);delete c.brief.photos;
  return reply(c.state==='bot'?lang(c,'Your photos have been removed from the demos and pending list. Previously saved copies are outside this chat.','Mapikicha abviswa.','Imifanekiso isisusiwe.'):'');
 }
 if(c.state==='bot'&&m.kind!=='text')return notice(e,c,m);
 if(c.state==='bot'&&use.test(m.input))return include(e,c,m);
 const r=await respond(e,c,m,history);
 if(c.state!=='bot'||oldBrand&&c.brand!==oldBrand||oldCategory&&c.category!==oldCategory||/^(start over|reset|different business|another business)[.! ]*$/i.test(m.input)){
  await clear(e,c.phone,m.seq);
 }
 if(!r.output||c.state!=='bot'||!c.category)return r;
 const raw=preview(c.category,c.brand);
 if(!r.output.includes(raw))return r;
 const title=c.brand||catalog.find(a=>a[0]===c.category)?.[2];
 if(!title)return r;
 const active=await sql(e,"SELECT id,n FROM wa_demos WHERE phone=? AND brand=? AND template=? AND n>0 AND expires>unixepoch() ORDER BY expires DESC LIMIT 1",c.phone,title,c.category).first();
 if(active&&c.brand)return card(c,active.id,lang(c,'Here’s the latest photo demo for '+title+'. The original 24-hour expiry still applies. Send DELETE PHOTOS to revoke it.','Heino demo ine mapikicha ye'+title+'.','Nansi idemo elemifanekiso ye'+title+'.'));
 const id=uuid();
 const pending=await sql(e,"SELECT 1 FROM wa_media WHERE phone=? AND state='pending' AND ts>unixepoch()-86400",c.phone).first();
 const extra=pending&&c.brand?lang(c,'\n\nReply USE PHOTOS to include your photos for 24 hours. Anyone with the link can see them.','\n\nTumirai USE PHOTOS kuisa mapikicha kwemaawa 24.','\n\nThumelani USE PHOTOS ukufaka imifanekiso okwamahola angu-24.'):'';
 await sql(e,'INSERT INTO wa_demos VALUES(?,?,?,?,0,unixepoch()+2592000)',id,c.phone,title,c.category).run();
 return card(c,id,r.output.replace(raw,'').replace(/\n{3,}/g,'\n\n').trim()+extra);
}

const escape=s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const headers={'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow, noarchive','Referrer-Policy':'no-referrer'};
const unavailable=()=>new Response('This demo is unavailable or has expired. Ask for a new preview on WhatsApp.',{status:404,headers});
export async function serveDemo(e,request,url){
 const match=url.pathname.slice(prefix.length).match(/^([0-9a-f]{32})(?:\/(card\.png|site|[0-5]))?$/);
 if(!match||!['HEAD','GET'].includes(request.method))return unavailable();
 const [,id,part]=match;
 const d=await sql(e,'SELECT brand,template,n FROM wa_demos WHERE id=? AND expires>unixepoch()',id).first();
 if(!d||!catalog.some(c=>c[0]===d.template))return unavailable();
 const base=urlFor(id),title=escape(d.brand),head=request.method==='HEAD';
 if(part==='card.png'){
  const art=await e.PHOTOS.get('cards-v1-'+d.template);
  if(!art||art.size>300000)return unavailable();
  const img=await thumbnail(await art.json(),d.brand);
  return new Response(head?null:img,{headers:{...headers,'Content-Type':'image/png','Content-Length':String(img.length)}});
 }
 if(part&&part!=='site'){
  if(+part>=d.n)return unavailable();
  const stored=await e.PHOTOS.get('photos/'+id+'/'+part);
  const type=stored?.httpMetadata?.contentType;
  if(!stored||!['image/png','image/jpeg'].includes(type))return unavailable();
  return new Response(head?null:stored.body,{headers:{...headers,'Content-Type':type,'Content-Security-Policy':"default-src 'none'; sandbox"}});
 }
 const demo=preview(d.template,d.brand);
 if(part==='site'){
  if(!d.n)return unavailable();
  const opts={headers:{...headers,'Content-Type':'text/html;charset=utf-8','Content-Security-Policy':"sandbox; default-src 'none'; img-src https://api.websites.co.zw https://assets.websites.co.zw https://images.unsplash.com data:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; base-uri 'none'; form-action 'none'; frame-ancestors https://api.websites.co.zw"}};
  const gallery='<section style="padding:24px 4%;background:#fff;color:#172031;font:600 20px system-ui"><h2 style="font:inherit;margin:0 0 14px">'+title+' · Photos</h2><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:10px">'+
   Array.from({length:d.n},(_,i)=>'<img alt="'+title+' photo '+(i+1)+'" style="width:100%;height:auto;max-height:65vh;object-fit:contain;border-radius:10px" src="'+base+'/'+i+'">').join('')+'</div></section>';
  if(head)return new Response(null,opts);
  try{
   // The hostname uses a same-zone wildcard route. Send only a clean GET through
   // the renderer's binding. No inbound request headers, photo handles or credentials.
   const view=new Request(demo,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(7000)});
   const r=await e.RENDERER.fetch(view);
   if(!r.ok||!r.headers.get('content-type')?.includes('text/html'))throw Error();
   let inserted=false;
   const add={element(el){if(!inserted){el.after(gallery,{html:true});inserted=true}}};
   const hero={element(el){el.setAttribute('src',base+'/0');el.removeAttribute('srcset');el.setAttribute('alt',d.brand)}};
   const clean=new HTMLRewriter()
    .on('script,iframe,object,embed,base,meta[http-equiv],img.logo-img,.wcz-wa-fab,.fab,body > div[style*="position:fixed"]',{element(el){el.remove()}})
    .on('a',{element(el){if(!el.getAttribute('href')?.startsWith('#'))el.removeAttribute('href')}})
    .on('head',{element(el){el.append('<style>.fade-up,.reveal,[class*="anim"]{opacity:1!important;visibility:visible!important;transform:none!important}button,input{pointer-events:none!important}*{animation:none!important}</style>',{html:true})}})
    .on('img.hero-bg,.hero-bg img,.hero-media img,.si-hero__bg img,.gh-hero-bg img,.cs-hero img',hero)
    .on('div.hero-bg[style]',{element(el){el.setAttribute('style','background-image:url('+base+'/0)')}})
    .on('section.hero,section#hero,section.si-hero,section.gh-hero,section.cs-hero,section:first-of-type',add)
    .on('body',{element(el){el.onEndTag(end=>{if(!inserted)end.before(gallery,{html:true})})}});
   return clean.transform(new Response(r.body,opts));
   }catch{
   const fallback='<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font:16px system-ui}header{height:54vh;display:flex;align-items:end;padding:28px;background:linear-gradient(#14213400,#142134bc),url('+base+'/0) center/cover}h1{color:white;font-size:clamp(30px,6vw,64px)}</style><header><h1>'+title+'</h1></header>'+gallery;
   return new Response(fallback,opts);
  }
 }
 const site=d.n?base+'/site':escape(demo);
 const trial='https://www.websites.co.zw/?intent=trial&amp;template='+d.template+'#start';
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<title>'+title+' · Website preview</title><meta property="og:title" content="'+title+' · Website preview"><meta property="og:site_name" content="Websites Zimbabwe">'+
  '<meta property="og:type" content="website"><meta property="og:url" content="'+base+'"><meta property="og:description" content="Open the live website demo for '+title+'. Sample content by Websites Zimbabwe.">'+
  '<meta property="og:image" content="'+base+'/card.png"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="720"><meta property="og:image:height" content="378"><meta property="og:image:alt" content="'+title+' website design">'+
  '<style>*{box-sizing:border-box}body{color:#fff;margin:0;background:#172335;font:14px system-ui;height:100vh;height:100dvh;display:flex;flex-direction:column}header{display:flex;align-items:center;gap:12px;padding:10px 4%}div{flex:1;min-width:0}strong{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}small{color:#c6d4e4}a{background:#a5ecd7;color:#12372d;padding:9px 14px;text-decoration:none;border-radius:20px;font-size:13px;font-weight:650}iframe{border:0;flex:1;width:100%;background:white}</style></head>'+
  '<body><header><div><strong>'+title+'</strong><small>'+(d.n?'Photo demo · 24h · sample details':'Website demo · sample content')+'</small></div><a href="'+trial+'">Try free for 14 days</a></header>'+
  '<iframe referrerpolicy="no-referrer" sandbox="'+(d.n?'':'allow-scripts allow-same-origin allow-popups')+'" title="'+title+' demo" src="'+site+'"></iframe></body></html>';
 return new Response(head?null:html,{headers:{...headers,'Content-Type':'text/html;charset=utf-8','Content-Security-Policy':"default-src 'none'; frame-src https://preview.websites.co.zw https://api.websites.co.zw; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'"}});
}
export async function deliver(e,phone,r){
 const base={messaging_product:'whatsapp',to:phone};
 const send=message=>meta(e,e.PHONE_ID+'/messages',{...base,...message});
 if(r.card){
  const {url,message,button}=r.card;
  const response=await send({type:'interactive',interactive:{type:'cta_url',header:{type:'image',image:{link:url+'/card.png'}},
    body:{text:message},action:{name:'cta_url',parameters:{display_text:button,url}}}});
  // Retry as text only after a definitive format/media rejection, never an ambiguous send.
  if(response?.messages?.[0]?.id||![100,131008,131009,131051,131053].includes(response?.error))return response;
 }
 return send({type:'text',text:{body:r.card?r.card.url+'\n\n'+r.card.message:r.output,preview_url:!!r.card}});
}
