const endpoint='https://app.websites.co.zw/api/merchant-whatsapp';
const controls='font:inherit;border:1px solid #abc9bf;border-radius:10px;padding:10px 15px;margin:6px 8px 6px 0;max-width:100%;min-height:46px;box-sizing:border-box;background:white;color:#174f4c;';
const primary='background:#11644e;color:white;border-color:#11644e;font-weight:700;';
export function mount(root,sites){
  if(!sites.length)return;
  root.style.cssText='scroll-margin-top:84px;margin:24px 0;background:white;color:#173a37;border:1px solid #cee3de;padding:clamp(16px,3vw,28px);border-radius:16px;font-size:16px;line-height:1.5;overflow-wrap:anywhere';
  function add(tag,label,style=''){
    const el=document.createElement(tag);
    el.textContent=label;
    el.style.cssText=style;
    root.append(el);
    return el;
  }
  const error=add('div','','color:#9e3710');
  error.role='alert';
  let busy=false,poll,tick,link,current,deadline,queued;
  function button(label,fn,main=false){
    const b=add('button',label,controls+'cursor:pointer;font-weight:600;'+(main?primary:''));
    b.type='button';
    b.onclick=fn;
  }
  function seconds(){
    return Math.max(0,Math.ceil((deadline-Date.now())/1000));
  }
  function expire(){
    link=null;
    render({...current,state:'expired'});
  }
  function clock(){
    const timer=add('div','','font-weight:700;font-variant-numeric:tabular-nums;padding:10px 14px;border-radius:10px;background:#e5f5ed;width:fit-content;margin:14px 0');
    timer.role='timer';
    const update=()=>{
      if(!root.isConnected){clearInterval(tick);return}
      const n=seconds();
      if(!n){expire();return}
      timer.textContent='Time left · '+String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
      if(n<=60){timer.style.background='#fff1d9';timer.style.color='#894408'}
    };
    tick=setInterval(update,1000);
    update();
  }
  async function refresh(body,automatic=false){
    if(!root.isConnected)return;
    if(busy){
      if(body&&!queued)queued=body;
      return;
    }
    busy=true;
    clearTimeout(poll);
    error.textContent='';
    const start=Date.now();
    try{
      const r=await fetch(endpoint,{method:body?'POST':'GET',cache:'no-store',signal:AbortSignal.timeout(12000),
        headers:{Authorization:'Bearer '+localStorage.getItem('wcz_token'),'Content-Type':'application/json'},
        body:body?JSON.stringify(body):undefined});
      let data=await r.json();
      if(!r.ok){
        error.textContent=data.error||(r.status===401?'Please sign in again.':'We could not check your link. Please try again.');
        if(r.status===409)poll=setTimeout(()=>refresh(),1800);
        return;
      }
      if(data.expired)data={...data.expired,state:'expired'};
      if(data.token)link={id:data.id,token:data.token};
      if(data.state!=='waiting'||link?.id!==data.id)link=null;
      if(data.state==='waiting'||data.state==='confirm'){
        deadline=data.serverTime?start+(data.expires-data.serverTime)*1000:data.expires*1000;
        if(!seconds()){data.state='expired';link=null}
      }
      // Keep keyboard focus and the WhatsApp button stable during background checks.
      if(!automatic||data.id!==current?.id||data.state!==current?.state)render(data);
      if(data.state==='waiting')poll=setTimeout(()=>refresh(null,true),5000);
    }catch{
      error.textContent='We could not check your link. Check your internet connection and try again.';
    }finally{
      busy=false;
      const next=queued;
      queued=null;
      if(next&&next.id&&next.id===current?.id&&next.action==='regenerate'&&['waiting','expired'].includes(current.state)){
        queueMicrotask(()=>refresh(next));
      }
      if(error.textContent){
        root.append(error);
        if(!root.querySelector('[data-retry]')){
          button('Check again',()=>refresh());
          root.lastChild.dataset.retry='true';
        }
      }else root.querySelector('[data-retry]')?.remove();
    }
  }
  function render(data){
    clearInterval(tick);
    current=data;
    const {state,id,site,ending,expires,products,copyEnabled,imagesEnabled}=data;
    root.replaceChildren();
    if(state==='unavailable'){root.hidden=true;document.querySelector('a[href="#merchant"]')?.remove();return}
    const heading={off:'Link your WhatsApp number',waiting:'Send your message',confirm:'Confirm your website',expired:'Your code has expired',linked:'WhatsApp connected'};
    const step={off:1,waiting:2,confirm:3}[state];
    add('div','WHATSAPP'+(step?'   ·   STEP '+step+' OF 3':''),'font-weight:700;color:#12654e;font-size:13px;letter-spacing:1px');
    add('h2',heading[state],'font-size:23px;line-height:1.2;margin:6px 0 12px');
    const name=sites.find(s=>s.id===site)?.site_name||'your website';
    function picker(){
      add('div','Website','margin-top:12px;font-weight:600');
      const el=add('select','',controls+'display:block;width:360px');
      el.setAttribute('aria-label','Website for WhatsApp');
      for(const s of sites)el.add(new Option(s.site_name||s.draft_subdomain||s.id,s.id));
      if(site)el.value=site;
      return el;
    }
    if(state==='off'){
      add('div','Check your website from WhatsApp. You can turn on product editing after you connect.');
      const choice=picker();
      add('div','Your WhatsApp number','margin-top:8px;font-weight:600');
      const phone=add('input','',controls+'display:block;width:360px');
      phone.type='tel';
      phone.autocomplete='tel';
      phone.placeholder='e.g. 077 123 4567';
      phone.setAttribute('aria-label','Your WhatsApp number');
      add('div','Use the number you’ll send the message from. You’ll have 10 minutes to finish.','margin-bottom:8px;font-size:15px');
      button('Link my number',()=>refresh({action:'start',site:choice.value,phone:phone.value}),true);
    }else{
      add('strong',name+' · WhatsApp ending '+ending,'display:block;margin-bottom:10px');
      const regenerate=()=>refresh({action:'regenerate',id});
      if(state==='expired'){
        add('div','The old code no longer works. Get a new one for the same number, then send the new message in WhatsApp.','margin:12px 0;color:#86400d');
        button('Generate new code',regenerate,true);
      }else if(state==='waiting'){
        if(link){
          add('div','Open WhatsApp and tap Send. The message is already written. Come back here to confirm your website.');
          clock();
          const a=add('a','Open WhatsApp',controls+primary+'display:inline-block;text-decoration:none');
          a.href='https://wa.me/263791121374?text='+encodeURIComponent('LINK MY WEBSITE '+link.token);
          a.target='_blank';
          a.rel='noopener noreferrer';
          a.onclick=e=>{if(!seconds()){e.preventDefault();expire()}};
        }else{
          add('div','Already sent the message? Check its status. Otherwise, generate a new code.');
          clock();
        }
        button('Check status',()=>refresh());
        add('div','Keep your code private. A new code cancels the previous one.','margin-top:10px;font-size:14px;color:#49615b');
        button('Generate new code',regenerate,!link);
        const help=add('details','','font-size:15px;margin:8px 0');
        const summary=document.createElement('summary');
        summary.textContent='No reply on WhatsApp?';
        summary.style.cursor='pointer';
        help.append(summary,'Check the last four digits above. If you previously sent STOP, send START first, then generate and send a new code.');
      }else if(state==='confirm'){
        add('div','We received your WhatsApp message. Only confirm if you sent it and the details above are yours.');
        clock();
        button('Confirm link',()=>refresh({action:'confirm',id}),true);

      }else if(state==='linked'){
        add('div','Send MY SITE to see your status or UNLINK WEBSITE to disconnect. Access expires '+new Date(expires*1000).toLocaleDateString()+'.');
        add('h3','Shop orders','margin:18px 0 6px;font-size:17px');
        add('div',data.orderAccess?'Send “Show my orders” from this number. Choose a new enquiry to confirm or a paid order to mark delivered.':'Allow this number to see order totals and status, confirm new enquiries and mark paid orders delivered. Switching websites requires fresh permission. Payment status is protected.');
        button(data.orderAccess?'Disable order access':'Enable order access',()=>refresh({action:data.orderAccess?'disableOrders':'enableOrders',id}));
        add('h3','Photos and brand colour','margin:18px 0 6px;font-size:17px');
        if(imagesEnabled){
          add('div','Send a photo and choose Logo, Banner or Gallery. You can also add a caption like “Use this as my website banner”.');
          const list=add('div','','display:grid;grid-template-columns:auto 1fr;gap:8px 14px;margin:12px 0;font-size:15px');
          for(const [caption,label] of [['SITE LOGO','Use as your logo'],['SITE BANNER','Change the main photo'],['ADD GALLERY','Add a gallery photo'],['REPLACE GALLERY 1','Replace the first photo']]){
            const code=document.createElement('strong'),meaning=document.createElement('span');
            code.textContent=caption;meaning.textContent=label;list.append(code,meaning);
          }
          add('div','Send one photo at a time. Check the preview and tap Save change within 10 minutes. Send MY IMAGES for more options.');
          const chat=add('a','Open WhatsApp',controls+primary+'display:inline-block;text-decoration:none');
          chat.href='https://wa.me/263791121374?text=MY%20IMAGES';
          chat.target='_blank';chat.rel='noopener noreferrer';
          button('Disable image editing',()=>refresh({action:'disableImages',id}));
        }else{
          add('div','Allow this phone to change your logo, main photo, gallery and brand colour. Every change needs approval in WhatsApp.');
          button('Enable image editing',()=>{
            if(confirm('Allow anyone using the phone ending '+ending+' to approve image and colour changes for '+name+'?'))refresh({action:'enableImages',id});
          });
        }
        add('h3','Website text','margin:18px 0 6px;font-size:17px');
        if(copyEnabled){
          add('div','Try “Make my About section more professional” or “Set my tagline to Made in Bulawayo”. Send MY TEXT to see your options.');
          button('Disable text editing',()=>refresh({action:'disableText',id}));
        }else{
          add('div','Allow this number to rewrite website text with AI and approve changes on WhatsApp. You can also use Edit text on your site card without linking a phone.');
          button('Enable text editing',()=>{
            if(confirm('Allow anyone using the phone ending '+ending+' to approve website text changes for '+name+'?'))refresh({action:'enableText',id});
          });
        }
        add('h3','Products','margin:18px 0 6px;font-size:17px');
        if(products){
          add('strong','Product editing enabled');
          add('div','Try “Show my products”, “Add Red dress for $25, 3 in stock” or “Mark Red dress as sold”. Review the details before saving.');
          button('Disable product editing',()=>refresh({action:'disableProducts',id}));
        }else{
          add('div','Product editing is off. Enabling edits lets anyone with this phone add public product photos, change prices and stock, or archive products after WhatsApp confirmation.');
          button('Enable product editing',()=>{
            if(confirm('Allow the phone ending '+ending+' to change the catalogue for '+name+'?'))refresh({action:'enableProducts',id});
          });
        }
        const a=add('a','Open full editor',controls+'display:inline-block');
        a.href='/editor/?site='+encodeURIComponent(site);
        if(sites.length>1){
          add("div","Switching websites turns off all WhatsApp editing permissions.","margin-top:16px");
          const choice=picker();
          button('Switch site',()=>refresh({action:'switch',site:choice.value,id}));
        }
      }
      button(state==='linked'?'Disconnect':'Cancel',()=>refresh({action:'unlink',id}));
    }
    root.append(error);
  }
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&root.isConnected&&['waiting','confirm'].includes(current?.state)){
      if(!seconds())expire();
      refresh(null,true);
    }
  });
  refresh().then(()=>{if(location.hash==='#merchant')root.scrollIntoView()});
}
