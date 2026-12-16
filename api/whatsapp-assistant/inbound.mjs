import {ingest} from './store.mjs';
const encoder = new TextEncoder();
const limit = 256 * 1024;
const reply = (status, body = '') => new Response(body, {
  status, headers: {'Cache-Control': 'no-store', 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff'}
});

export async function checkChallenge(query, secret) {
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

export async function receive(request, env, ctx) {
  const secret=env.META_APP_SECRET;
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
  if(env.LEGACY_ONLY)return reply(200,'OK');
  if(!env.PHONE_ID)return reply(503);
  if (data?.object !== 'whatsapp_business_account' || !Array.isArray(data.entry) ||
      !data.entry.length || !data.entry.every(e => e?.id===env.WABA_ID && Array.isArray(e?.changes) &&
      e.changes.length && e.changes.every(c => c?.field === 'messages' &&
      c.value?.messaging_product === 'whatsapp' &&
      c.value.metadata?.phone_number_id === env.PHONE_ID))) return reply(403);
  try {await ingest(env,ctx,data);return reply(200,'OK')}
  catch{return reply(503)}
}


