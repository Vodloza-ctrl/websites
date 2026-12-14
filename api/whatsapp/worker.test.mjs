import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import worker from './worker.mjs';
const env = {WHATSAPP_VERIFY_TOKEN:randomUUID(), META_APP_SECRET:randomUUID()};
const url = 'https://api.websites.co.zw/webhooks/whatsapp';
const query = '?hub.mode=subscribe&hub.challenge=00123&hub.verify_token=' + env.WHATSAPP_VERIFY_TOKEN;
const get = (q,e=env) => worker.fetch(new Request(url+q),e);
test('challenge and fail closed',async()=>{
  assert.equal(await (await get(query)).text(),'00123');
  assert.equal((await get(query,{})).status,503);
  for(const q of ['',query+'x',query+'&hub.mode=subscribe',query.replace('00123','abc')])
    assert.equal((await get(q)).status,403);
  assert.equal((await get('/other')).status,404);
});
const payload=JSON.stringify({object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:'837240762814312'}}}]}]});
const post=async(body,signed=body,e=env)=>{
  const mac=createHmac('sha256',env.META_APP_SECRET).update(signed).digest('hex');
  return (await worker.fetch(new Request(url,{method:'POST',body,headers:{'Content-Type':'application/json','X-Hub-Signature-256':'sha256='+mac}}),e)).status;
};
test('signed envelope, ownership scope, tampering and limits',async()=>{
  assert.equal(await post(payload),200);
  assert.equal(await post(payload,payload,{}),503);
  assert.equal(await post(payload+' ',payload),401);
  assert.equal(await post(payload.replace('837240762814312','other')),403);
  assert.equal(await post('{'),400);
  assert.equal(await post('x'.repeat(262145)),413);
});
