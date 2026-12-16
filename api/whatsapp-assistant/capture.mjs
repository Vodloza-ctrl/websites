// Cloudflare Browser Run CDP binding, scoped to a single temporary tab.
// Only rendered HTML from our demo builder is accepted, never a URL from chat.
const endpoint='https://fake.host/v1/devtools/browser';
export async function capture(binding,html){
 const signal=AbortSignal.timeout(9000);
 const start=await binding.fetch(endpoint+'?keep_alive=10000',{method:'POST',signal});
 if(!start.ok)throw Error('launch_'+start.status);
 const {sessionId}=await start.json();
 const conn=await binding.fetch(endpoint+'/'+sessionId,{headers:{Upgrade:'websocket','cf-brapi-client':'websites-preview-cdp/1'},signal});
 const ws=conn.webSocket;
 if(!ws)throw Error('connect_'+conn.status);
 ws.accept();
 let seq=0;
 const pending=new Map();
 function finish(){
  for(const op of pending.values())op.reject(Error('ended'));
  pending.clear();
 }
 ws.addEventListener('message',evt=>{
  if(typeof evt.data!=='string')return;
  const o=JSON.parse(evt.data),op=pending.get(o.id);
  if(!op)return;
  pending.delete(o.id);
  if(o.error)op.reject(Error('cdp_'+op.method.split('.').pop()));else op.resolve(o.result);
 });
 ws.addEventListener('error',finish);ws.addEventListener('close',finish);
 signal.addEventListener('abort',finish,{once:true});
 function call(method,params={},sessionId){
  return new Promise((resolve,reject)=>{
   if(signal.aborted)return reject(Error('timeout'));
   const id=++seq;
   pending.set(id,{resolve,reject,method});
   ws.send(JSON.stringify({method,params,sessionId,id}));
  });
 }
 try{
  const target=await call('Target.createTarget',{url:'about:blank'});
  const page=await call('Target.attachToTarget',{targetId:target.targetId,flatten:true});
  const cmd=(m,p)=>call(m,p,page.sessionId);
  const [,tree]=await Promise.all([cmd('Emulation.setDeviceMetricsOverride',{width:1080,height:567,mobile:false,deviceScaleFactor:1}),cmd('Page.getFrameTree')]);
  await cmd('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html});
  const ready=await cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{
   await Promise.race([new Promise(r=>setTimeout(r,3200)),Promise.all([document.fonts.ready,...Array.from(document.images).filter(x=>x.getBoundingClientRect().top<567).slice(0,4).map(x=>x.decode().catch(()=>{}))])]);
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   const cover=document.querySelector('.hero-bg > img[fetchpriority="high"]');
   return !!document.body && (!cover||!!cover.naturalWidth);
  })()`});
  if(!ready.result?.value)throw Error('layout');
  const {data}=await cmd('Page.captureScreenshot',{format:'jpeg',quality:84,fromSurface:true});
  if(!data||data.length>500000||!data.startsWith('/9j/'))throw Error('screenshot');
  return Uint8Array.from(atob(data),c=>c.charCodeAt(0));
 }finally{
  try{ws.send(JSON.stringify({id:++seq,method:'Browser.close'}));ws.close(1000,'done')}catch{}
  finish();
 }
}

