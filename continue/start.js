'use strict';
const el=id=>document.getElementById(id);
const secret=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
let token='',busy=false;
const step=name=>{for(const f of document.forms)f.hidden=f.id!==name};
const errors={
 recheck:'Your .com choice could not be verified. Return to WhatsApp and check another name.',
 expired:'This private link is no longer valid. Send GO LIVE in your original WhatsApp chat for a fresh link.',
 claimed:'This draft is saved to another account. Sign in with the original email.',
 needs_review:'We couldn’t match a unique private design to your number. Lenni can help you keep the right one.',
 unauthorized:'Please reopen the link in WhatsApp and verify your email again.',
 invalid_code:'That code didn’t match. Check your email and try again.',
 code_expired_or_missing:'Request a new email code to continue.',
 rate_limited:'Please wait a few minutes before requesting another code.'
};
async function api(path,data){
 const headers={'Content-Type':'application/json'};
 if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('https://app.websites.co.zw/'+path,{method:'POST',headers,body:JSON.stringify(data),redirect:'error',credentials:'omit'});
 const result=await r.json();
 if(!r.ok||result.error)throw Error(result.error||'retry');
 return result;
}
async function load(confirm=false){
 const r=await api('api/whatsapp-draft',{secret,confirm,contact:el('contact').checked,plan:el('plan').value});
 if(r.id){
  localStorage.setItem('wcz_token',token);
  if(r.checkout){location.replace('/checkout/?site='+encodeURIComponent(r.id)+'&plan='+r.checkout);return}
  location.replace('/editor/?site='+encodeURIComponent(r.id));
  return;
 }
 el('title').textContent=r.brand;
 el('details').textContent=[r.template.replaceAll('-',' '),r.city,r.offer,r.hours,r.images?r.images+' images'+(r.hasLogo?' including your logo':''):'',r.accent].filter(Boolean).join('\n');
 if(r.direct){
  el('plan').value=r.direct.tld;
  el('plan').parentElement.hidden=true;
  el('details').textContent+='\n'+r.direct.names.join(', ')+'\nReview the current price before authorising payment. Your domain is subject to verification.';
  el('review').querySelector('button').textContent='Approve design and continue to payment';
  document.querySelector('footer').textContent='This saves your design without starting a trial. Your domain isn’t reserved yet.';
 }
 step('review');
}
function submit(name,fn){
 el(name).onsubmit=async e=>{
  e.preventDefault();if(busy)return;
  busy=true;
  const buttons=el(name).querySelectorAll('button');
  buttons.forEach(b=>b.disabled=true);
  el('status').textContent=name==='review'?'Saving your website…':'Please wait…';
  try{await fn();el('status').textContent=''}
  catch(err){
   el('status').textContent=errors[err.message]||'We couldn’t finish. Please try again.';
   if(['expired','claimed','needs_review','unauthorized'].includes(err.message)){step('');el('help').hidden=false}
  }finally{busy=false;buttons.forEach(b=>b.disabled=false)}
 };
}
submit('emailForm',async()=>{
 const email=el('email').value.trim();
 await api('auth/request-otp',{channel:'email',email});
 el('destination').textContent='Enter the code sent to '+email+'.';
 step('verify');el('code').focus();
});
el('change').onclick=()=>{token='';el('status').textContent='';el('code').value='';step('emailForm')};
submit('verify',async()=>{
 if(!token)token=(await api('auth/verify-otp',{email:el('email').value.trim(),code:el('code').value})).token;
 if(!token)throw Error('invalid_code');
 await load();
});
submit('review',()=>load(true));
if(!/^[0-9a-f]{32}$/.test(secret)){step('');el('status').textContent=errors.expired;el('help').hidden=false}
