// Shared UI. Failure here must never interrupt checkout or the site list.
const api='https://app.websites.co.zw/api/billing';
const wa='https://wa.me/263791121374?text=';
function add(parent,tag,label,css=''){
  const el=document.createElement(tag);
  el.textContent=label;
  el.style.cssText=css;
  parent.append(el);
  return el;
}
function action(parent,label,fn){
  const el=add(parent,'button',label,'font:inherit;font-weight:600;background:white;border:1px solid #ccd6dd;border-radius:9px;padding:8px 13px;cursor:pointer;color:#124d50;margin:6px 8px 4px 0');
  el.type='button';
  el.onclick=async()=>{
    el.disabled=true;
    try{await fn();}catch{el.textContent='Unavailable · Try again';}
    finally{el.disabled=false;}
  };
}
async function get(path,action,pdf=false){
  const token=localStorage.getItem('wcz_token');
  const r=await fetch(api+path,{method:action?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:action?JSON.stringify({action}):undefined,cache:'no-store'});
  if(!r.ok)throw Error('Unavailable');
  return pdf?r.blob():r.json();
}
function link(parent,label,message){
  const a=add(parent,'a',label,'display:inline-block;font-weight:600;color:#006648;padding:9px 5px');
  a.href=wa+encodeURIComponent(message);
  a.target='_blank';
  a.rel='noopener noreferrer';
}
async function preferences(box,command){
  const r=await get('/whatsapp',command);
  box.replaceChildren();
  if(r.token){
    add(box,'div','Press Send in WhatsApp within 10 minutes to confirm. Keep the link private, then return here.');
    link(box,'Open WhatsApp','WEBSITE UPDATES '+r.token);
    action(box,'Check connection',()=>preferences(box));
    action(box,'Cancel',()=>preferences(box,'disable'));
  }else if(r.status==='linked'){
    add(box,'div','WhatsApp updates on · ending '+r.ending);
    action(box,'Turn off updates',()=>preferences(box,'disable'));
  }else{
    add(box,'div','Optional · Get payment, activation and domain updates for your account on WhatsApp. Reply STOP to opt out.');
    action(box,'Connect WhatsApp',()=>preferences(box,'link'));
  }
}
const date=t=>new Date(t*1000).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
async function history(box,offset=0){
  const r=await get('?offset='+offset);
  box.replaceChildren();
  if(!offset&&r.updates.length){
    const details=add(box,'details','','margin:12px 0');
    add(details,'summary','Latest website updates','cursor:pointer;font-weight:600');
    for(const u of r.updates)add(details,'p',date(u.created)+' · '+u.title+' — '+u.detail,'margin:10px 0');
  }
  if(!r.payments.length)add(box,'p','Your website payments and paid invoices will appear here.','padding:12px 0');
  for(const p of r.payments){
    const item=add(box,'article','','border-top:1px solid #dde3e6;padding:14px 0');
    add(item,'strong',p.site_name+' · '+p.service);
    add(item,'div',date(p.confirmed_at||p.created_at)+' · '+p.currency+' '+Number(p.amount).toFixed(2)+' · '+(p.test?'Test · ':'')+p.status,'font-weight:600');
    add(item,'div',p.reference,'color:#506071;font-size:13px');
    if(p.status==='paid'&&p.confirmed_at)action(item,'Download invoice (PDF)',async()=>{
      const file=await get('/invoice?ref='+encodeURIComponent(p.reference),null,true);
      const a=document.createElement('a');
      a.href=URL.createObjectURL(file);
      a.download='invoice-'+p.reference+'.pdf';
      a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    });
    else add(item,'div','If you were charged, contact us before trying again.');
    link(item,'Payment help on WhatsApp','Payment issue '+p.reference);
  }
  if(offset)action(box,'Newer payments',()=>history(box,offset-15));
  if(r.more)action(box,'Older payments',()=>history(box,offset+15));
  action(box,'Refresh payments',()=>history(box,0));
}
export function mount(root,full=false){
  root.style.cssText='background:#fff;color:#172b40;padding:20px;border:1px solid #dde3e6;border-radius:16px;margin:22px 0;font-size:14px;line-height:1.55;overflow-wrap:anywhere';
  if(full)add(root,'h2','Payments & receipts','margin-bottom:12px;font-size:21px');
  const prefs=add(root,'div','','background:#f1f8f6;border-radius:12px;padding:14px;margin-bottom:12px');
  preferences(prefs).catch(()=>action(prefs,'Check WhatsApp updates',()=>preferences(prefs)));
  if(full){
    const box=add(root,'div','Loading payments…');
    history(box).catch(()=>{box.textContent='Could not load payments. ';action(box,'Try again',()=>history(box));});
  }
}
