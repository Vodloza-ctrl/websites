const endpoint='https://app.websites.co.zw/api/';
async function post(admin,data){
  const response=await fetch(endpoint+(admin?'admin/partners':'partner-invite'),{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+localStorage.getItem(admin?'wcz_admin_secret':'wcz_token')},
    body:JSON.stringify(data)
  });
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'Please refresh and try again.');
  return result;
}
function dialog(title){
  const d=document.createElement('dialog');
  d.setAttribute('aria-label',title);
  d.innerHTML=`<style>
  dialog.partner{margin:auto;padding:24px;width:min(470px,94vw);max-height:90dvh;border:0;border-radius:18px;color:#172820;background:white;font:15px/1.45 system-ui;box-shadow:0 24px 80px #0003}
  dialog.partner::backdrop{background:#071b19a8}
  .partner h2{font:700 24px/1.15 system-ui;margin:5px 0 10px}
  .partner p{margin:12px 0;overflow-wrap:anywhere}
  .partner label{display:block;margin:12px 0;font-weight:600;font-size:13px}
  .partner input:not([type=checkbox]),.partner select,.partner textarea{box-sizing:border-box;width:100%;padding:10px;border:1px solid #abbab3;border-radius:7px;font:15px system-ui;display:block;margin-top:5px;color:#15291f;background:white}
  .partner button{cursor:pointer;border:0;background:#12513f;color:white;font:600 14px system-ui;padding:11px 14px;border-radius:8px;margin:5px 6px 0 0}
  .partner button.secondary{color:#19332a;background:#edf2ef}
  .partner button:disabled{opacity:.55}
  .partner small{font-weight:700;letter-spacing:.12em;color:#356953}
  .partner [role=alert]{color:#9a2715}
  </style><button type="button" class="secondary" style="float:right">Close</button>
  <small>WEBSITES · PARTNERS</small><h2></h2><p role="alert"></p><form></form>`;
  d.className='partner';
  d.querySelector('h2').textContent=title;
  d.querySelector('button').onclick=()=>d.close();
  d.onclose=()=>d.remove();
  document.body.append(d);d.showModal();
  const form=d.querySelector('form'),error=d.querySelector('[role=alert]');
  form.onsubmit=e=>e.preventDefault();
  async function run(fn){
    error.textContent='';
    const buttons=form.querySelectorAll('button');
    buttons.forEach(b=>b.disabled=true);
    try{await fn()}catch(e){error.textContent=e.message;d.scrollTop=0}
    finally{buttons.forEach(b=>b.disabled=false)}
  }
  function note(t){const p=document.createElement('p');p.textContent=t;form.append(p)}
  function button(label,fn,secondary=false){
    const b=document.createElement('button');b.type='button';b.textContent=label;
    if(secondary)b.className='secondary';
    b.onclick=()=>run(fn);form.append(b);
  }
  return {form,note,button,run,d};
}
const date=t=>new Date(t*1000).toLocaleDateString('en-GB');
const terms='<label>Sponsorship term<select name="months"><option value="6">6 months</option><option value="12" selected>12 months</option><option value="24">24 months</option><option value="0">No expiry</option></select></label>';
export async function admin(site){
  const {form,note,button,run,d}=dialog('Promotional partner');
  const call=(action,extra={})=>post(true,{site,action,...extra});
  async function refresh(){
    const {site:s,invite:i}=await call('status');
    form.replaceChildren();
    note(s.site_name+' · '+s.status);
    if(i)note(i.person+' · '+i.recipient+' · WhatsApp ending '+i.ending+' · '+i.reason);
    if(i?.accepted){
      note('Accepted '+date(i.accepted)+' · '+(s.expires_at?'Expires '+date(s.expires_at):'No expiry'));
      if(s.expires_at){
        form.insertAdjacentHTML('beforeend',terms);
        button('Extend sponsorship',async()=>{
          if(!confirm('Extend this sponsorship at no charge?'))return;
          await call('renew',{months:form.elements.months.value,expiry:s.expires_at});await refresh();
        });
      }
      return;
    }
    if(i){
      note((i.deadline*1000>Date.now()?'Pending until ':'Expired ')+date(i.deadline));
      button('Revoke invitation',async()=>{await call('revoke',{deadline:i.deadline});await refresh()},true);
    }
    form.insertAdjacentHTML('beforeend',`<label>Full name<input name="person" required maxlength="100"></label>
      <label>Owner’s sign-in email<input name="email" type="email" required maxlength="199"></label>
      <label>WhatsApp number<input name="phone" type="tel" required placeholder="+263 7…"></label>
      <label>Website address<input name="slug" required pattern="[a-z0-9\\-]+" maxlength="60">.websites.co.zw</label>
      ${terms}<label>Reason · internal only<input required name="reason" maxlength="240" placeholder="Marketing partnership"></label>
      <label><input type="checkbox" required> I approve transferring this site and its existing records to this recipient upon acceptance.</label>`);
    const f=form.elements;
    f.person.value=i?.person||'';f.email.value=i?.recipient||'';f.reason.value=i?.reason||'Marketing partnership';
    f.slug.value=i?.target||s.draft_subdomain;f.slug.readOnly=s.status==='published';
    f.months.value=i?.months??(s.status==='published'&&!s.expires_at?0:12);
    note((s.status==='draft'?'Acceptance publishes the draft. Check the address and remove sample content first.':'The existing live address stays in place.')+' US$0. No payment or automatic charge. Custom domains are separate.');
    button(i?'Replace invitation':'Create private invitation',async()=>{
      if(!form.reportValidity())return;
      const result=await call('issue',{name:f.person.value,email:f.email.value,phone:f.phone.value,slug:f.slug.value,reason:f.reason.value,months:f.months.value});
      const recipient=f.email.value;form.replaceChildren();note('Share privately with '+recipient+'. Valid until '+date(result.deadline)+'. This link is shown once. No message was sent.');
      const link=document.createElement('textarea');link.readOnly=true;link.rows=4;link.value=result.link;form.append(link);
      button('Copy invitation',async()=>{link.select();await navigator.clipboard.writeText(link.value);note('Copied.')});
      button('Manage invitation',refresh,true);d.scrollTop=0;
    });
  }
  await run(refresh);
}
export async function accept(token){
  const {form,note,button,run,d}=dialog('Your sponsored website');
  const call=(action,consent=false)=>post(false,{token,action,consent});
  await run(async()=>{
    const i=await call('review');
    note(i.name+' · '+i.site);
    note(i.target+'.websites.co.zw');
    note('US$0 · '+(i.months?i.months+' months':'No expiry')+' · No automatic charge.');
    note(i.publish?'Accepting makes you the owner and publishes this draft immediately.':'Accepting transfers the live website and its existing records to your account.');
    note('You can link WhatsApp ending '+i.ending+' separately after acceptance.');
    button(i.publish?'Accept and publish':'Accept ownership',async()=>{
      await call('accept',true);sessionStorage.removeItem('partnerInvite');
      history.replaceState(null,'',location.pathname+'#merchant');
      form.replaceChildren();note('Your site is ready. Select Edit in your dashboard. Under WhatsApp, link your number, send the verification message, confirm the site and enable text and image editing.');
      button('Open dashboard',()=>location.reload());
    });
    button('Decide later',()=>{sessionStorage.removeItem('partnerInvite');d.close()},true);
  });
}
