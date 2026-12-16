const encoder = new TextEncoder();
const limit = 256 * 1024;
const reply = (status, body = '') => new Response(body, {
  status, headers: {'Cache-Control': 'no-store', 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff'}
});

async function checkChallenge(query, secret) {
  if (!secret || secret.length < 32) return reply(503);
  const token = query.get('hub.verify_token');
  const challenge = query.get('hub.challenge');
  if (['hub.mode', 'hub.challenge', 'hub.verify_token'].some(k => query.getAll(k).length !== 1) ||
      query.get('hub.mode') !== 'subscribe' || !/^\d{1,64}$/.test(challenge) ||
      !token || token.length > 256) return reply(403);
  const hash = value => crypto.subtle.digest('SHA-256', encoder.encode(value));
  const [a,b] = await Promise.all([hash(token), hash(secret)]);
  let diff = 0;
  const actual = new Uint8Array(a), expected = new Uint8Array(b);
  for (let i = 0; i < 32; i++) diff |= actual[i] ^ expected[i];
  return diff === 0 ? reply(200, challenge) : reply(403);
}

async function receive(request, secret, env) {
  const signature = request.headers.get('x-hub-signature-256') || '';
  if (!/^sha256=[a-f0-9]{64}$/i.test(signature)) return reply(401);
  if (!secret) return reply(503);
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) return reply(415);
  if (Number(request.headers.get('content-length')) > limit) return reply(413);
  if (!request.body) return reply(400);
  const bytes = new Uint8Array(limit);
  let length = 0;
  for await (const chunk of request.body) {
    if (length + chunk.length > limit) return reply(413);
    bytes.set(chunk, length);
    length += chunk.length;
  }
  const body = bytes.subarray(0, length);
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    {name: 'HMAC', hash: 'SHA-256'}, false, ['verify']);
  const mac = Uint8Array.from(signature.slice(7).match(/../g), s => parseInt(s, 16));
  if (!await crypto.subtle.verify('HMAC', key, mac, body)) return reply(401);
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(body)); }
  catch { return reply(400); }
  if (data?.object !== 'whatsapp_business_account' || !Array.isArray(data.entry) ||
      !data.entry.length || !data.entry.every(e => Array.isArray(e?.changes) &&
      e.changes.length && e.changes.every(c => c?.field === 'messages' &&
      c.value?.messaging_product === 'whatsapp' &&
      c.value.metadata?.phone_number_id === env.WA_PHONE_ID))) return reply(403);

  const senders = new Set(env.WA_TESTERS.split(',').map(x=>x.trim()));
  for (const entry of data.entry) for (const {value} of entry.changes) {
    if (!Array.isArray(value.messages)) continue; // delivery receipts
    for (const m of value.messages) {
      if (!senders.has(m?.from) || !/^\d{7,15}$/.test(m.from) ||
          !/^wamid\.[A-Za-z0-9+/=_-]{5,240}$/.test(m.id) ||
          !/^\d{10}$/.test(m.timestamp) || Math.abs(Date.now()/1000-Number(m.timestamp))>300 ||
          m.type!=='text' || typeof m.text?.body!=='string' || !m.text.body.trim() ||
          m.text.body.length>1500 || !value.contacts?.some(c=>c.wa_id===m.from)) continue;
      const room=env.CHATS.get(env.CHATS.idFromName(env.WA_PHONE_ID+':'+m.from));
      const result=await room.fetch('https://internal/accept',{method:'POST',body:JSON.stringify({
        id:m.id,from:m.from,timestamp:m.timestamp,type:'text',text:{body:m.text.body}
      })});
      if (!result.ok) return reply(503);
    }
  }
  return reply(200,'OK');
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(url.origin!==env.CALLBACK_ORIGIN || url.pathname!=='/webhooks/whatsapp') return reply(404);
    if(request.method==='GET') return checkChallenge(url.searchParams,env.WHATSAPP_VERIFY_TOKEN);
    if(request.method!=='POST') return reply(405);
    if(!env.WA_KEY || !env.WA_TESTERS || !env.STAGE || !/^\d+$/.test(env.WA_PHONE_ID)) return reply(503);
    return receive(request,env.META_APP_SECRET,env);
  }
};

export class Chat {
  constructor(state,env) { this.db=state.storage; this.env=env; }
  async fetch(request) {
    const m=await request.json();
    await this.db.transaction(async tx=>{
      if(await tx.get(m.id)) return;
      const seq=(await tx.get('seq')||0)+1;
      await tx.put('seq',seq);
      await tx.put(m.id,{at:Date.now(),status:'queued'});
      await tx.put('pending:'+String(seq).padStart(12,'0'),m);
      const alarm=await tx.getAlarm();
      if(!alarm || alarm>Date.now()+1000) await tx.setAlarm(Date.now()+10);
    });
    return reply(200);
  }
  async alarm() {
    const db=this.db;
    const [[key,m]=[]]=await db.list({prefix:'pending:',limit:1});
    if(!m){
      const seen=await db.list({prefix:'wamid.'});
      for(const [id,row] of seen) if(Date.now()-row.at>=86400000) await db.delete(id);
      if((await db.list({prefix:'wamid.',limit:1})).size && !(await db.getAlarm()))
        await db.setAlarm(Date.now()+3600000);
      return;
    }
    await db.setAlarm(Date.now()+60000);
    const row=await db.get(m.id);
    let status='review';
    try {
      if(row.status==='queued' && Date.now()/1000-Number(m.timestamp)<300){
        status=await this.process(m,row);
        if(status==='busy' && (row.tries||0)<4){
          await db.put(m.id,{...row,tries:(row.tries||0)+1});
          await db.setAlarm(Date.now()+2000);
          return;
        }
      }
    } catch { status='review'; }
    if(status==='review'||status==='busy') console.warn('whatsapp_review_required');
    await db.transaction(async tx=>{
      await tx.put(m.id,{at:row.at,status});
      await tx.delete(key);
      await tx.setAlarm(Date.now()+50);
    });
  }
  async process(m,row) {
    const e=this.env;
    if(!e.WA_TESTERS.split(',').map(x=>x.trim()).includes(m.from)) return 'blocked';
    const response=await e.STAGE.fetch('https://stage.internal/integration/whatsapp/v2',{
      method:'POST',headers:{Authorization:'Bearer '+e.WA_KEY,'Content-Type':'application/json'},
      body:JSON.stringify({field:'messages',messaging_product:'whatsapp',metadata:{phone_number_id:e.WA_PHONE_ID},
        messages:[m],contacts:[{wa_id:m.from}]}),signal:AbortSignal.timeout(25000)
    });
    if(response.status===409) return 'busy';
    if(!response.ok) return 'review';
    const {results}=await response.json();
    const r=results?.[0];
    if(results?.length!==1 || r?.sender!==m.from || r.id!==m.id) return 'review';
    if(r.notify_admin && !r.alert_sent) console.warn('whatsapp_staff_requested');
    if(r.silent || !r.reply) return 'silent';
    if(typeof r.reply!=='string'||r.reply.length>4096) return 'review';
    if(e.SEND_MODE!=='tester') return 'dry-run';
    if(!e.WHATSAPP_ACCESS_TOKEN || !/^v\d+\.0$/.test(e.WA_GRAPH_VERSION)) return 'review';
    // Claim before external I/O. An ambiguous send must never be replayed automatically.
    await this.db.put(m.id,{...row,status:'sending'});
    const sent=await fetch('https://graph.facebook.com/'+e.WA_GRAPH_VERSION+'/'+e.WA_PHONE_ID+'/messages',{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+e.WHATSAPP_ACCESS_TOKEN,'Content-Type':'application/json'},
      body:JSON.stringify({messaging_product:'whatsapp',to:m.from,type:'text',text:{body:r.reply,preview_url:false}})
    });
    return sent.ok && (await sent.json()).messages?.[0]?.id?'accepted':'review';
  }
}
