// Plain text only. AI and edits stay in this dialog until the owner approves.
export async function openCopy(site){
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-labelledby','copy-title');
  dialog.id='site-copy';
  const style=document.createElement('style');
  style.textContent=`
    #site-copy{margin:auto;width:min(580px,94vw);max-height:90dvh;border:0;border-radius:18px;padding:clamp(16px,4vw,28px);color:#163733;background:white;box-sizing:border-box;overflow-wrap:anywhere;font:16px/1.45 "Hanken Grotesk",sans-serif}
    #site-copy::backdrop{background:#0c2426a6}
    #site-copy h2{margin:0;font-size:23px} #site-copy label{display:block;font-weight:700;margin:15px 0 6px}
    #site-copy :is(textarea,select,button){font:inherit;border:1px solid #b9ceca;border-radius:10px;color:inherit;padding:10px;background:white;min-height:44px;box-sizing:border-box}
    #site-copy :is(textarea,select){display:block;width:100%;resize:vertical}
    #site-copy button{cursor:pointer;margin:6px 6px 0 0;font-weight:600}
    #site-copy button.primary{background:#12634e;color:white;border-color:#12634e}
    #site-copy button:disabled{opacity:.55;cursor:wait}
    #site-copy .muted{font-size:15px;color:#506763;margin:5px 0}
    #site-copy .sample{white-space:pre-wrap;padding:12px;background:#f1f5f5;border-radius:10px}
    #site-copy .new{background:#e5f7ed} #site-copy .error{color:#902f10;margin-top:10px}
    #site-copy .close{float:right;font-size:14px;margin:0 0 8px 10px}
  `;
  dialog.append(style);
  const panel=document.createElement('div');
  dialog.append(panel);
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
  let data,field,buffer,request='',busy=false;
  function add(tag,text,css=''){
    const el=document.createElement(tag);
    el.className=css;
    el.textContent=text;
    panel.append(el);
    return el;
  }
  function button(text,fn,css){
    const b=add('button',text,css);
    b.onclick=fn;
    return b;
  }
  function title(text){
    panel.replaceChildren();
    button('Close',()=>dialog.close(),'close');
    add('h2',text).id='copy-title';
    if(data)add('div',data.title,'muted');
    dialog.scrollTop=0;
  }
  async function run(body,done){
    if(busy)return;
    busy=true;
    panel.querySelector('.error')?.remove();
    const pending=add('div',({read:'Loading your text…',suggest:'Writing a suggestion…',save:'Saving…'})[body.action],'muted');
    pending.role='status';
    const controls=panel.querySelectorAll('button:not(.close),textarea,select');
    controls.forEach(el=>el.disabled=true);
    try{
      const r=await fetch('https://app.websites.co.zw/api/site-copy',{method:'POST',cache:'no-store',
        headers:{Authorization:'Bearer '+localStorage.getItem('wcz_token'),'Content-Type':'application/json'},
        body:JSON.stringify({site,version:data?.version,key:field?.key,...body})});
      const value=await r.json();
      if(!r.ok)throw Error(value.error||'Check your sign-in and try again.');
      if(dialog.open)done(value);
    }catch(e){
      add('div',e.message,'error').role='alert';
    }finally{
      pending.remove();controls.forEach(el=>el.disabled=false);busy=false;
    }
  }
  function edit(){
    title('Edit website text');
    add('label','Which part?').htmlFor='copy-section';
    const pick=add('select','');
    pick.id='copy-section';
    for(const f of data.fields)pick.add(new Option(f.label,f.key));
    pick.value=field.key;
    pick.onchange=()=>{
      if(buffer!==field.value&&!confirm('Discard your unsaved words and change section?')){pick.value=field.key;return}
      field=data.fields.find(f=>f.key===pick.value);
      buffer=field.value;request='';edit();
    };
    add('label','Your words').htmlFor='copy-words';
    const words=add('textarea','');
    words.rows=4;words.id='copy-words';words.value=buffer;
    words.placeholder='Write a few facts about what you offer and who you help.';
    const count=add('div','','muted');
    words.oninput=()=>{buffer=words.value;count.textContent=buffer.length+' / '+field.max+' characters for this section'};
    words.oninput();
    button('Review my text',()=>review(buffer.trim()),'primary');
    add('label','Or ask AI for help').htmlFor='copy-request';
    const ask=add('textarea','');
    ask.id='copy-request';ask.rows=2;ask.maxLength=600;ask.value=request;
    ask.placeholder='Example · Make it friendlier and mention our free consultations.';
    ask.oninput=()=>request=ask.value;
    const suggest=instruction=>run({action:'suggest',instruction,value:buffer},v=>review(v.text));
    button('Get suggestion',()=>suggest(request.trim()||'Improve this text.'),'primary');
    for(const label of ['Fix grammar','Make professional','Make persuasive','Shorten','Expand'])button(label,()=>suggest(label));
    add('div','Only send public business information. Up to 20 AI suggestions per website each day. Nothing changes until you approve.','muted');
  }
  function review(text){
    panel.querySelector('.error')?.remove();
    if(!text||text.length>field.max||text===field.value){
      add('div','Enter new wording between 1 and '+field.max+' characters.','error').role='alert';
      return;
    }
    title('Review your changes');
    add('label','Current · '+field.label);
    add('div',field.value||'No custom text yet','sample');
    add('label','Proposed · '+field.label);
    add('div',text,'sample new');
    add('p',data.live?'Check every fact. Approving updates your live website.':'Check every fact. Saving keeps your current publishing status.');
    button(data.live?'Approve and update live site':'Approve and save',()=>run({action:'save',value:text,approved:true},v=>{
      title('Text saved');
      add('p',v.message);
      button('Done',()=>dialog.close(),'primary');
    }),'primary');
    button('Edit wording',()=>{buffer=text;edit()});
    button('Discard',()=>dialog.close());
  }
  title('Edit website text');
  await run({action:'read'},v=>{data=v;field=data.fields[0];buffer=field.value;edit()});
}
