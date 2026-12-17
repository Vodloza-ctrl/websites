const endpoint='https://app.websites.co.zw/api/merchant-whatsapp';
const controls='font:inherit;border:1px solid #b6ceca;border-radius:9px;padding:9px 12px;margin:6px 7px 4px 0;max-width:100%;box-sizing:border-box;background:white;color:#174f4c;';
export function mount(root,sites){
  if(!sites.length)return;
  root.style.cssText='margin:24px 0;background:#f4faf8;color:#173a37;border:1px solid #cee3de;padding:20px;border-radius:16px;font-size:15px;line-height:1.55;overflow-wrap:anywhere';
  const add=(tag,label,style='')=>{
    const el=document.createElement(tag);
    el.textContent=label;
    el.style.cssText=style;
    root.append(el);
    return el;
  };
  const error=add('div','');
  error.role='alert';
  let busy=false,timer,link;
  function button(label,fn){
    const b=add('button',label,controls+'cursor:pointer;font-weight:600');
    b.type='button';
    b.onclick=fn;
  }
  async function refresh(body){
    if(busy||!root.isConnected)return;
    busy=true;
    clearTimeout(timer);
    error.textContent='';
    try{
      const r=await fetch(endpoint,{method:body?'POST':'GET',cache:'no-store',
        headers:{Authorization:'Bearer '+localStorage.getItem('wcz_token'),'Content-Type':'application/json'},
        body:body?JSON.stringify(body):undefined});
      const data=await r.json();
      if(!r.ok)throw Error(data.error||'Sign in again or refresh the page to check your link.');
      if(data.token)link={id:data.id,token:data.token};
      if(data.state!=='waiting'||link?.id!==data.id)link=null;
      render(data);
    }catch(e){
      error.textContent=e.message;
      if(!root.querySelector('button'))button('Retry',()=>refresh());
      root.append(error);
    }finally{busy=false}
  }
  function render({state,id,site,ending,expires,products}){
    root.replaceChildren();
    if(state==='unavailable'){root.hidden=true;return}
    add('h2','WhatsApp site access','font-size:19px;margin:0 0 6px');
    const name=sites.find(s=>s.id===site)?.site_name||'your website';
    function picker(){
      const el=add('select','',controls);
      el.setAttribute('aria-label','Website for WhatsApp');
      for(const s of sites)el.add(new Option(s.site_name||s.draft_subdomain||s.id,s.id));
      if(site)el.value=site;
      return el;
    }
    if(state==='off'){
      add('div','Check one site’s status from your own WhatsApp for 30 days. This is read-only and separate from billing alerts.');
      const choice=picker();
      const phone=add('input','',controls);
      phone.type='tel';
      phone.placeholder='WhatsApp number (+263…)';
      phone.setAttribute('aria-label','Your WhatsApp number');
      button('Link my number',()=>refresh({action:'start',site:choice.value,phone:phone.value}));
    }else{
      add('strong',name+' · WhatsApp ending '+ending);
      if(state==='waiting'){
        add('div','Send the prefilled message from this number, then return here to confirm by '+new Date(expires*1000).toLocaleTimeString()+'. Keep the code private. If you previously sent STOP, send START first.');
        if(link){
          const a=add('a','Open WhatsApp',controls+'display:inline-block;background:#12655a;color:white;text-decoration:none');
          a.href='https://wa.me/263791121374?text='+encodeURIComponent('LINK MY WEBSITE '+link.token);
          a.target='_blank';
          a.rel='noopener noreferrer';
        }else add('div','If you still need a code, cancel and start again.');
        button('Check status',()=>refresh());
        timer=setTimeout(()=>refresh(),5000);
      }else if(state==='confirm'){
        add('div','Phone verified. Confirm only if you sent the message and recognise this site and number.');
        button('Confirm link',()=>refresh({action:'confirm',id}));
      }else if(state==='linked'){
        add('div','Send MY SITE to see your status or UNLINK WEBSITE to disconnect. Access expires '+new Date(expires*1000).toLocaleDateString()+'.');
        if(products){
          add('strong','Product editing enabled');
          add('div','Send MY PRODUCTS for prices and stock. To add an item, send a photo captioned ADD PRODUCT Red dress | 25 | 3 for three dresses at US$25 each. Review the preview before confirming. Switching sites turns editing off.');
          button('Disable product editing',()=>refresh({action:'disableProducts',id}));
        }else{
          add('div','Read-only. Enabling edits lets anyone with this phone add public product photos, change prices and stock, or archive products after WhatsApp confirmation.');
          button('Enable product editing',()=>{
            if(confirm('Allow the phone ending '+ending+' to change the catalogue for '+name+'?'))refresh({action:'enableProducts',id});
          });
        }
        const a=add('a','Open full editor',controls+'display:inline-block');
        a.href='/editor/?site='+encodeURIComponent(site);
        if(sites.length>1){
          const choice=picker();
          button('Switch site',()=>refresh({action:'switch',site:choice.value,id}));
        }
      }
      button(state==='linked'?'Disconnect':'Cancel',()=>refresh({action:'unlink',id}));
    }
    root.append(error);
  }
  refresh().then(()=>{if(location.hash==='#merchant')root.scrollIntoView()});
}
